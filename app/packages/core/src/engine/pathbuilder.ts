/**
 * Импорт персонажа из Pathbuilder 2e .
 *
 * Файл Pathbuilder — это не данные Foundry, а готовые итоги сборки: названия по-английски, ранги навыков,
 * выбранные черты по ячейкам, снаряжение и заклинания. Персонаж собирается заново конструктором — теми же
 * командами, что нажимает игрок: родословная, наследие, предыстория, класс, повышения, черты. Поэтому
 * результат — обычный персонаж конструктора, его можно дальше повышать и править.
 *
 * Вопросы правил («выбери божество», «учение», «черта от особенности») отвечаются по самому файлу:
 * среди особенностей класса, черт и их выборов ищется то, что совпадает с вариантом. Не совпало — берётся
 * первый вариант, и это попадает в отчёт.
 *
 * Самодельное не теряется : оружие, которого нет в библиотеке, становится «своим оружием»;
 * выданные Ведущим и мифические черты встают вне ячеек; чего в библиотеке нет — записывается чертой-заглушкой
 * и перечисляется в отчёте импорта.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { adoptSkillRanks, type BuildCommand, type BuilderCatalog, type CatalogEntry, type CatalogKind, type CustomWeapon } from './builder.ts';
import type { CompanionKind, CompanionStage } from './companions.ts';
import { sluggifyText } from './prerequisites.ts';
import { learnRitual, learnSpell, markBookOverflow, prepareSlot, addSpellEntry, TRADITIONS } from './spellcasting.ts';

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

export interface ImportNote {
  /** Что: feat, item, weapon, armor, spell, choice, language, lore, check, familiar. */
  kind: string;
  name: string;
  note: string;
}

export interface ImportChoice {
  label: string;
  value: unknown;
}

export interface ImportApi {
  createCharacter(name: string): Promise<string>;
  actor(id: string): Any;
  build(id: string, command: BuildCommand): Promise<{ ok: boolean; error?: string }>;
  catalog: BuilderCatalog;
  /** Пока идёт импорт, вопросы правил отвечает импорт (возвращает номер варианта). */
  setAnswerer(answer: ((prompt: string, item: string | null, choices: ImportChoice[], itemSlug?: string | null) => number) | null): void;
  /** Прямые изменения персонажа (заклинания, предметы) — по очереди с остальными командами движка. */
  serial<T>(action: () => Promise<T>): Promise<T>;
  /** Включить свободный архетип в движке (телефон: у каждого персонажа свой). Нет или false — включить нельзя. */
  freeArchetype?(value: boolean): Promise<boolean>;
  /** Создать спутника  и привязать его к хозяину. */
  addCompanion?(
    masterId: string,
    options: { kind: CompanionKind; name?: string; subtypeUuid?: string | null; specificUuid?: string | null; stage?: CompanionStage; abilityUuids?: string[] },
  ): Promise<string>;
}

interface PbBuild {
  name: string;
  class: string;
  level: number;
  ancestry: string;
  heritage: string;
  background: string;
  deity?: string;
  keyability?: string;
  gender?: string;
  age?: string;
  languages?: string[];
  abilities?: { str: number; dex: number; con: number; int: number; wis: number; cha: number; breakdown?: { ancestryFree?: string[]; ancestryBoosts?: string[]; ancestryFlaws?: string[]; backgroundBoosts?: string[]; classBoosts?: string[]; mapLevelledBoosts?: Record<string, string[]> } };
  proficiencies?: Record<string, number>;
  feats?: unknown[][];
  specials?: string[];
  lores?: [string, number][];
  equipment?: unknown[][];
  equipmentContainers?: Record<string, { containerName?: string }>;
  weapons?: { name: string; qty?: number; prof?: string; die?: string; pot?: number; str?: string; mat?: string | null; grade?: string; display?: string; runes?: string[]; damageType?: string }[];
  armor?: { name: string; qty?: number; prof?: string; pot?: number; res?: string; mat?: string | null; grade?: string; display?: string; worn?: boolean; runes?: string[] }[];
  money?: { pp?: number; gp?: number; sp?: number; cp?: number };
  spellCasters?: { name: string; magicTradition: string; spellcastingType: string; ability: string; proficiency: number; innate?: boolean; perDay?: number[]; spells?: { spellLevel: number; list: string[] }[]; prepared?: { spellLevel: number; list: string[] }[] }[];
  focusPoints?: number;
  focus?: Record<string, Record<string, { focusSpells?: string[]; focusCantrips?: string[] }>>;
  rituals?: string[];
  acTotal?: { acTotal?: number };
  attributes?: { ancestryhp?: number; classhp?: number; bonushp?: number; bonushpPerLevel?: number };
  familiars?: { name?: string; type?: string; specific?: string | null; abilities?: string[] }[];
  pets?: { name?: string; type?: string; animal?: string; specific?: string | null; mature?: boolean; nimble?: boolean; savage?: boolean; indomitable?: boolean; abilities?: string[]; equipment?: unknown[] }[];
}

/** Это файл Pathbuilder: «{ success, build }» с классом и родословной. */
export function isPathbuilderFile(data: unknown): data is { success: boolean; build: PbBuild } {
  if (typeof data !== 'object' || data === null) return false;
  const build = (data as { build?: unknown }).build;
  return 'success' in data && typeof build === 'object' && build !== null && typeof (build as PbBuild).class === 'string' && typeof (build as PbBuild).ancestry === 'string';
}

const slug = (text: unknown): string => sluggifyText(String(text ?? '').replace(/[’']/g, ''));

/** Прежние названия Pathbuilder → названия ремастера в библиотеке. */
const ALIASES: Record<string, string[]> = {
  dezna: ['Desna'],
  oil: ['Oil (1 pint)', 'Oil'],
  'waterproof carrying case': ['Waterproof Firearm Carrying Case'],
  'black powder': ['Black Powder (Dose)', 'Black Powder'],
  chain: ['Chain (10 feet)', 'Chain'],
  ladder: ['Ladder (10-foot)', 'Ladder'],
  spellbook: ['Spellbook (Blank)', 'Spellbook'],
  'formula book': ['Formula Book (Blank)', 'Formula Book'],
  'repair kit': ['Repair Toolkit'],
  'repair kit (superb)': ['Repair Toolkit (Superb)'],
  "healer's tools": ["Healer's Toolkit"],
  "healer's tools (expanded)": ["Healer's Toolkit (Expanded)"],
  "thieves' tools": ["Thieves' Toolkit"],
  "thieves' tools (infiltrator)": ["Thieves' Toolkit (Infiltrator)"],
  "alchemist's tools": ["Alchemist's Toolkit"],
  'thunderstone (lesser)': ['Blasting Stone (Lesser)'],
  'thunderstone (moderate)': ['Blasting Stone (Moderate)'],
  'thunderstone (greater)': ['Blasting Stone (Greater)'],
  'thunderstone (major)': ['Blasting Stone (Major)'],
  rations: ['Rations (1 week)', 'Rations'],
  'leather armor': ['Leather Armor'],
  'scorching ray': ['Scorching Ray', 'Blazing Bolt'],
  'magic missile': ['Force Barrage'],
  'burning hands': ['Breathe Fire'],
  'ray of frost': ['Frostbite'],
  'produce flame': ['Ignition'],
  'magic weapon': ['Runic Weapon'],
  'mage armor': ['Mystic Armor'],
};
const MATERIAL_ALIASES: Record<string, string> = {
  darkwood: 'duskwood',
  mithral: 'dawnsilver',
  coldiron: 'cold-iron',
  sovereignsteel: 'sovereign-steel',
  keepstone: 'keep-stone',
};
const REMASTER_PROPERTY_RUNES: Record<string, string> = {
  vitalizing: 'disrupting',
  'vitalizing-greater': 'greaterDisrupting',
  'greater-vitalizing': 'greaterDisrupting',
  animated: 'dancing',
  quickstrike: 'speed',
  'spell-reservoir': 'spellStoring',
};
const REINFORCING: Record<string, number> = { minor: 1, lesser: 2, moderate: 3, greater: 4, major: 5, supreme: 6 };
const attr = (text: unknown): string => String(text ?? '').slice(0, 3).toLowerCase();
const DAMAGE: Record<string, string> = { P: 'piercing', S: 'slashing', B: 'bludgeoning' };
const STRIKING: Record<string, number> = { striking: 1, greaterstriking: 2, 'greater-striking': 2, majorstriking: 3, 'major-striking': 3 };
const RESILIENT: Record<string, number> = { resilient: 1, greaterresilient: 2, 'greater-resilient': 2, majorresilient: 3, 'major-resilient': 3 };

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n]!;
}

class Importer {
  readonly notes: ImportNote[] = [];
  readonly companionIds: string[] = [];
  /** Что есть в файле, — для ответов на вопросы правил. */
  private readonly hints = new Map<string, number>();
  /** Порядок особенностей в specials: более ранняя (например, основной орден 1-го ур.) идёт раньше. */
  private readonly specialOrder = new Map<string, number>();
  /** Минимальный уровень, на котором черта получена в файле (для сопоставления GrantItem с уровнем выбора). */
  private readonly featLevels = new Map<string, number>();
  /** Прямые связи «родительская особенность/черта → выбранная дочерняя черта/вариант» по структуре Pathbuilder. */
  private readonly parentChildren = new Map<string, Set<string>>();
  /** Уровень текущего выбора (1 при выборе класса/родословной, уровень черты в цикле черт). */
  private currentLevel = 1;
  private pickedSkillsInItem = new Set<string>();
  private currentCreatingUuid: string | null = null;
  private id = '';
  /** В файле свободный архетип, а включить его нельзя (настройка кампании в Ложе выключена). */
  private freeArchetypeOff = false;
  private readonly api: ImportApi;
  private readonly pb: PbBuild;

  constructor(api: ImportApi, pb: PbBuild) {
    this.api = api;
    this.pb = pb;
    const add = (text: unknown, weight: number): void => {
      const key = slug(text);
      if (key) this.hints.set(key, Math.max(this.hints.get(key) ?? 0, weight));
    };
    const addChild = (parentSlug: string, childSlug: string): void => {
      if (!parentSlug || !childSlug) return;
      let set = this.parentChildren.get(parentSlug);
      if (!set) {
        set = new Set();
        this.parentChildren.set(parentSlug, set);
      }
      set.add(childSlug);
    };
    (pb.specials ?? []).forEach((special, index) => {
      add(special, 3);
      const sKey = slug(special);
      if (sKey && !this.specialOrder.has(sKey)) this.specialOrder.set(sKey, index);
      // «Hunter's Edge: Precision» → и «precision».
      for (const part of String(special).split(/[:(),]/)) add(part, 2);
    });
    const slotOwner = new Map<string, string>();
    for (const feat of pb.feats ?? []) {
      const slot = String(feat[4] ?? '');
      const mode = String(feat[5] ?? '');
      const nameSlug = slug(feat[0]);
      if (slot && mode !== 'childChoice' && nameSlug) slotOwner.set(slot, nameSlug);
    }
    if (pb.heritage && !slotOwner.has('Heritage Feat')) slotOwner.set('Heritage Feat', slug(pb.heritage));
    for (const feat of pb.feats ?? []) {
      const nameSlug = slug(feat[0]);
      const choiceText = typeof feat[1] === 'string' ? feat[1] : null;
      const choiceSlug = choiceText ? slug(choiceText) : '';
      const type = String(feat[2] ?? '');
      const featLevel = Number(feat[3] ?? 1) || 1;
      const mode = String(feat[5] ?? '');
      const parentSlot = typeof feat[6] === 'string' ? feat[6] : null;
      if (nameSlug) {
        const prev = this.featLevels.get(nameSlug);
        if (prev === undefined || featLevel < prev) this.featLevels.set(nameSlug, featLevel);
      }
      if (mode === 'childChoice' && parentSlot) {
        const parentSlug = slotOwner.get(parentSlot);
        if (parentSlug) addChild(parentSlug, nameSlug);
      }
      if (choiceSlug && choiceSlug !== nameSlug) {
        addChild(nameSlug, choiceSlug);
        add(choiceText, 5);
      }
      // «childChoice» и «Awarded Feat» не должны проигрывать обычным чертам из несвязанных ячеек.
      const weight = mode === 'childChoice' ? 6 : /awarded/i.test(type) ? 4 : 2;
      add(feat[0], weight);
    }
    if (pb.deity && pb.deity !== 'Not set') add(pb.deity, 4);
    // «Martial Disciple (Acrobatics)»: выбор внутри предыстории или наследия — в скобках.
    for (const name of [pb.heritage, pb.background]) {
      add(name, 2);
      for (const part of String(name ?? '').split(/[()]/)) add(part, 3);
    }
    for (const lore of pb.lores ?? []) add(lore[0], 1);
  }

  note(kind: string, name: string, note: string): void {
    this.notes.push({ kind, name, note });
  }

  private actor(): Any {
    return this.api.actor(this.id);
  }

  private async run(command: BuildCommand, what: string): Promise<boolean> {
    this.pickedSkillsInItem.clear();
    this.currentCreatingUuid = 'uuid' in command && typeof command.uuid === 'string' ? command.uuid : null;
    try {
      const result = await this.api.build(this.id, command);
      if (!result.ok) this.note('check', what, result.error ?? 'не получилось');
      return result.ok;
    } finally {
      this.currentCreatingUuid = null;
    }
  }

  private find(kind: CatalogKind, names: string[]): CatalogEntry | null {
    // Названия после ремастера: Pathbuilder иногда пишет прежние.
    const list = [...new Set(names.flatMap((name) => [name.trim(), ...(ALIASES[name.trim().toLowerCase()] ?? [])]).filter(Boolean))];
    if (!list.length) return null;
    const pickPreferred = (entries: CatalogEntry[], keyOf: (entry: CatalogEntry) => string, targets: string[]): CatalogEntry | null => {
      for (const target of targets) {
        const same = entries.filter((entry) => keyOf(entry) === target);
        if (same.length) return same.find((entry) => entry.remaster) ?? same[0]!;
      }
      return entries[0] ?? null;
    };
    const found = this.api.catalog.list({ kind, namesEn: list });
    if (found.length) return pickPreferred(found, (entry) => entry.nameEn.toLowerCase(), list.map((n) => n.toLowerCase()));
    // Пунктуация и дефисы между Pathbuilder и PF2e расходятся («Bull's-Eye» ↔ «Bull's Eye»): ищем по slug.
    const slugList = [...new Set(list.map(slug).filter(Boolean))];
    if (slugList.length) {
      const bySlug = this.api.catalog.list({ kind, slugs: slugList });
      if (bySlug.length) return pickPreferred(bySlug, (entry) => entry.slug ?? '', slugList);
    }
    // Божество: русское название или однозначная опечатка в 1 букву (Dezna → Desna).
    if (kind === 'deity') {
      const deities = this.api.catalog.list({ kind: 'deity' });
      const normRu = (text: string): string => text.trim().toLowerCase().replace(/ё/g, 'е');
      for (const name of list) {
        const ru = normRu(name);
        const exactRu = deities.filter((entry) => normRu(entry.name) === ru);
        if (exactRu.length) return exactRu.find((entry) => entry.remaster) ?? exactRu[0]!;
      }
      for (const name of list) {
        const lower = name.toLowerCase();
        const nameSlug = slug(name);
        if (lower.length < 4) continue;
        const fuzzy = deities.filter((entry) => levenshtein(lower, entry.nameEn.toLowerCase()) === 1 || (entry.slug ? levenshtein(nameSlug, entry.slug) === 1 : false));
        const uniqueKeys = new Set(fuzzy.map((entry) => entry.slug ?? entry.nameEn.toLowerCase()));
        if (uniqueKeys.size === 1 && fuzzy.length) return fuzzy.find((entry) => entry.remaster) ?? fuzzy[0]!;
      }
    }
    return null;
  }

  /** Ответ на вопрос правил по файлу: вариант, чьё название совпадает с особенностью или чертой из файла. */
  answer(prompt: string, item: string | null, choices: ImportChoice[], itemSlug: string | null = null): number {
    const direct = (itemSlug ? this.parentChildren.get(itemSlug) : undefined) ?? (item ? this.parentChildren.get(slug(item)) : undefined);
    const totalSpecials = Math.max(1, this.specialOrder.size);
    let best = -1;
    let bestScore = -Infinity;
    choices.forEach((choice, index) => {
      const keys = new Set<string>();
      const value = choice.value;
      const raw = typeof value === 'object' && value !== null ? ((value as Json)['value'] ?? (value as Json)['uuid']) : value;
      let doc: Any = null;
      if (typeof raw === 'string' && /^(Compendium|Actor)\./.test(raw)) {
        doc = G.fromUuidSync?.(raw);
        if (doc?.slug) keys.add(String(doc.slug));
        if (doc?.system?.slug) keys.add(String(doc.system.slug));
        const tail = raw.split('.').pop();
        if (tail && !/^[A-Za-z0-9]{16}$/.test(tail)) keys.add(slug(tail));
      } else if (typeof raw === 'string') keys.add(slug(raw));
      keys.add(slug(choice.label));
      const duplicatePenalty = doc?.type === 'feat' && Number(doc.system?.maxTakable ?? 1) <= 1 && this.hasFeat(String(doc.slug ?? '')) ? 8 : 0;
      // Совпадение уровня выданной черты (GrantItem): основной орден 1-го ур. (Leshy Familiar на 1 ур.) не путается с Order Explorer (Storm Born на 4 ур.).
      let grantLevelBonus = 0;
      if (Array.isArray(doc?.system?.rules)) {
        for (const rule of doc.system.rules) {
          if (rule?.key !== 'GrantItem' || typeof rule.uuid !== 'string' || !/^Compendium\./.test(rule.uuid)) continue;
          const granted = G.fromUuidSync?.(rule.uuid);
          const gSlug = String(granted?.slug ?? granted?.system?.slug ?? '');
          const gLevel = gSlug ? this.featLevels.get(gSlug) : undefined;
          if (gLevel === undefined) continue;
          if (gLevel === this.currentLevel) grantLevelBonus = Math.max(grantLevelBonus, 4);
          else if (gLevel > this.currentLevel && grantLevelBonus === 0) grantLevelBonus = -2;
        }
      }
      for (const key of keys) {
        if (!key) continue;
        const specialIdx = this.specialOrder.get(key);
        const orderBonus = specialIdx !== undefined && this.currentLevel === 1 ? 0.2 * (1 - specialIdx / totalSpecials) : 0;
        if (direct) {
          for (const child of direct) {
            const dScore = child === key ? 100 : child.startsWith(`${key}-`) || key.startsWith(`${child}-`) ? 60 : 0;
            const total = dScore + grantLevelBonus + orderBonus - duplicatePenalty;
            if (dScore > 0 && total > bestScore) {
              bestScore = total;
              best = index;
            }
          }
        }
        for (const [hint, weight] of this.hints) {
          const score = hint === key ? 10 + weight : hint.startsWith(`${key}-`) || key.startsWith(`${hint}-`) ? 5 + weight : hint.length > 3 && key.length > 3 && (hint.includes(key) || key.includes(hint)) ? 2 + weight : 0;
          const total = score + grantLevelBonus + orderBonus - duplicatePenalty;
          if (score > 0 && total > bestScore) {
            bestScore = total;
            best = index;
          }
        }
      }
    });
    // Вариант предыстории/черты, чей GrantItem выдаёт черту, которая есть в файле Pathbuilder (напр. Outskirt Dweller → None → Terrain Expertise).
    if (this.currentCreatingUuid) {
      const parentDoc = G.fromUuidSync?.(this.currentCreatingUuid);
      const grantRules = Array.isArray(parentDoc?.system?.rules) ? parentDoc.system.rules.filter((r: Any) => r?.key === 'GrantItem' && typeof r.uuid === 'string') : [];
      if (grantRules.length) {
        const wantedGrants = grantRules
          .map((r: Any) => ({ rule: r, doc: G.fromUuidSync?.(r.uuid) }))
          .filter(({ doc }: Any) => doc?.slug && this.featLevels.has(String(doc.slug)));
        if (wantedGrants.length) {
          let grantIdx = -1;
          let grantBest = 0;
          choices.forEach((choice, index) => {
            const raw = typeof choice.value === 'object' && choice.value !== null ? String((choice.value as Json)['value'] ?? '') : String(choice.value ?? '');
            if (!raw) return;
            for (const { rule } of wantedGrants) {
              const predStr = JSON.stringify(rule.predicate ?? []);
              if (predStr.includes(`:${raw}"`) || predStr.includes(`:${raw}:`)) {
                const score = predStr.includes(`background-variant:${raw}`) ? 30 : 20;
                if (score > grantBest) {
                  grantBest = score;
                  grantIdx = index;
                }
              }
            }
          });
          if (grantIdx >= 0) return grantIdx;
        }
      }
    }
    if (best >= 0) return best;
    // Выбор навыка классом или чертой (например, у Воина: Акробатика или Атлетика) — по обученным навыкам из файла.
    const skillIdx = this.fittingSkill(choices);
    if (skillIdx !== null) return skillIdx;
    // «Получить новый предмет» или выбрать свой (клановый кинжал, зелёное оружие): новый — как в Pathbuilder.
    const fresh = choices.findIndex((choice) => /новый предмет|new item/i.test(choice.label));
    if (fresh >= 0) return fresh;
    // Особенность спрашивает о себе самой (клановый кинжал дварфа): первый вариант и есть обычный выбор.
    if (item && choices[0]?.label === item) return 0;
    // Божество, которого в файле нет («Not set»): то, чей божественный источник и навык совпадают с файлом,
    // а не первое по алфавиту — иначе у жреца с «Исцеляющим источником» вышел бы «губящий» и чужой навык.
    const deity = this.fittingDeity(choices);
    if (deity) {
      this.note('choice', item ?? prompt, `в файле божества нет — выбрано «${deity.label}»: его источник и навык совпадают с файлом; проверь в конструкторе: «Основа» → «Выборы», кнопка «×»`);
      return deity.index;
    }
    this.note('choice', item ?? prompt, `в файле ответа нет — выбрано «${choices[0]?.label ?? '—'}», проверь в конструкторе: «Основа» → «Выборы», кнопка «×» — ответить заново`);
    return 0;
  }

  /** Выбор среди навыков (например, классовый навык Воина): обученный в файле и ещё не обученный у персонажа. */
  private fittingSkill(choices: ImportChoice[]): number | null {
    const skills = G.CONFIG?.PF2E?.skills ?? {};
    if (!choices.length) return null;
    const keys = choices.map((choice) => {
      const value = choice.value;
      const raw = typeof value === 'object' && value !== null ? ((value as Json)['value'] ?? value) : value;
      return typeof raw === 'string' && raw in skills ? raw : null;
    });
    if (keys.some((key) => key === null)) return null;
    const proficiencies = (this.pb.proficiencies ?? {}) as Record<string, number>;
    const actorSkills = this.actor()?.system?.skills ?? {};
    let best = -1;
    let bestScore = 0;
    keys.forEach((skill, index) => {
      if (!skill || this.pickedSkillsInItem.has(skill)) return;
      const prof = Number(proficiencies[skill] ?? 0) || 0;
      if (prof < 2) return;
      const currentRank = Number(actorSkills[skill]?.rank ?? 0) || 0;
      const score = (currentRank === 0 ? 10 : 0) + prof;
      if (score > bestScore) {
        bestScore = score;
        best = index;
      }
    });
    if (best >= 0 && keys[best]) {
      this.pickedSkillsInItem.add(keys[best]!);
      return best;
    }
    // Фолбэк: любой ещё не выбранный в этом предмете навык
    const fallbackIdx = keys.findIndex((s) => s && !this.pickedSkillsInItem.has(s));
    if (fallbackIdx >= 0 && keys[fallbackIdx]) {
      this.pickedSkillsInItem.add(keys[fallbackIdx]!);
      return fallbackIdx;
    }
    return null;
  }

  /** Среди вариантов-божеств — подходящее файлу: источник (исцеляющий или губящий) и навык божества. */
  private fittingDeity(choices: ImportChoice[]): { index: number; label: string } | null {
    const docs = choices.map((choice) => {
      const value = choice.value;
      const raw = typeof value === 'object' && value !== null ? ((value as Json)['value'] ?? (value as Json)['uuid']) : value;
      return typeof raw === 'string' && /^Compendium\./.test(raw) ? G.fromUuidSync?.(raw) : null;
    });
    if (!docs.length || docs.some((doc) => doc?.type !== 'deity')) return null;
    const specials = (this.pb.specials ?? []).map((special) => String(special).toLowerCase());
    const font = specials.some((special) => special.includes('healing font')) ? 'heal' : specials.some((special) => special.includes('harmful font')) ? 'harm' : null;
    const proficiencies = (this.pb.proficiencies ?? {}) as Record<string, number>;
    let best = -1;
    let bestScore = -1;
    docs.forEach((doc, index) => {
      const fonts: string[] = doc.system?.font ?? [];
      const skills: unknown = doc.system?.skill;
      const list = Array.isArray(skills) ? skills : typeof skills === 'string' ? [skills] : [];
      // Святость из файла («Holy», «Unholy»): божество должно её позволять — от неё зависят черты вроде «Божественного наказания».
      const sanctification: string[] = doc.system?.sanctification?.what ?? [];
      const holy = specials.includes('holy') ? 'holy' : specials.includes('unholy') ? 'unholy' : null;
      const score = (font && fonts.includes(font) ? 4 : 0) + (holy && sanctification.includes(holy) ? 3 : 0) + (list.some((skill) => typeof skill === 'string' && Number(proficiencies[skill] ?? 0) >= 2) ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = index;
      }
    });
    return best >= 0 && bestScore > 0 ? { index: best, label: choices[best]!.label } : null;
  }

  async start(): Promise<string> {
    const pb = this.pb;
    this.id = await this.api.createCharacter(pb.name || 'Персонаж из Pathbuilder');
    const level = Math.max(1, Math.min(20, Math.trunc(Number(pb.level) || 1)));
    await this.run({ type: 'level', value: level }, 'Уровень');
    if (pb.feats?.some((feat) => /free archetype/i.test(String(feat[4] ?? '')))) {
      await this.run({ type: 'freeArchetype', value: true }, 'Свободный архетип');
      // На телефоне свободный архетип — у каждого персонажа свой: хозяин включает его в движке.
      // В Ложе это настройка кампании: выключена — черты архетипа встанут вне ячеек.
      if (!(await this.api.freeArchetype?.(true))) this.freeArchetypeOff = true;
    }

    const plain = (text: string): string => text.replace(/ \(.*\)$/, '');
    await this.basic('ancestry', [pb.ancestry]);
    await this.basic('heritage', [pb.heritage, plain(pb.heritage), `${plain(pb.heritage)} ${pb.ancestry}`]);
    await this.basic('background', [pb.background, plain(pb.background)]);
    await this.basic('class', [pb.class]);
    if (pb.deity && pb.deity !== 'Not set' && !this.actor().deity) await this.basic('deity', [pb.deity]);

    await this.boosts();
    await this.feats();
    await this.languages();
    await this.skills();
    await this.inventory();
    await this.spells();
    await this.details();
    this.compare();
    await this.api.serial(async () => {
      await this.actor().update({ 'flags.lodge.importReport': G._replace(this.notes.map((item) => ({ ...item }))), 'flags.lodge.importedFrom': 'pathbuilder' });
    });
    return this.id;
  }

  private async basic(what: 'ancestry' | 'heritage' | 'background' | 'class' | 'deity', names: string[]): Promise<void> {
    const entry = this.find(what, names);
    if (!entry) {
      this.note(what, names[0] ?? what, 'нет в библиотеке — выбери в конструкторе сам');
      return;
    }
    await this.run({ type: 'pick', what, uuid: entry.uuid }, entry.name);
  }

  private async boosts(): Promise<void> {
    const breakdown = this.pb.abilities?.breakdown;
    if (!breakdown) return;
    const actor = this.actor();
    const free = (breakdown.ancestryFree ?? []).map(attr);
    const fixed = (breakdown.ancestryBoosts ?? []).map(attr);
    const hasFixed = Object.values(actor.ancestry?.system?.boosts ?? {}).some((slot: Any) => Array.isArray(slot?.value) && slot.value.length === 1);
    // Два свободных вместо повышений и изъяна родословной.
    if (actor.ancestry && fixed.length === 0 && free.length >= 2 && hasFixed) await this.run({ type: 'alternateBoosts', value: true }, 'Два свободных повышения родословной');
    for (const attribute of free) await this.run({ type: 'boost', group: 'ancestry', attribute }, `Повышение родословной: ${attribute}`);
    for (const attribute of (breakdown.backgroundBoosts ?? []).map(attr)) await this.run({ type: 'boost', group: 'background', attribute }, `Повышение предыстории: ${attribute}`);
    const key = attr(breakdown.classBoosts?.[0] ?? this.pb.keyability);
    const cls = this.actor().class;
    if (key && cls && cls.system?.keyAbility?.selected !== key) {
      const options: string[] = cls.system?.keyAbility?.value ?? [];
      if (options.includes(key)) await this.run({ type: 'boost', group: 'class', attribute: key }, 'Ключевой атрибут');
      else {
        // Ключевой атрибут вне списка класса (у плута его меняет род деятельности) — ставим как в файле.
        await this.api.serial(() => this.actor().class.update({ 'system.keyAbility.selected': key }));
      }
    }
    for (const [level, list] of Object.entries(breakdown.mapLevelledBoosts ?? {})) {
      for (const attribute of list.map(attr)) await this.run({ type: 'boost', group: `level-${Number(level)}`, attribute }, `Повышение ${level} уровня: ${attribute}`);
    }
  }

  private hasFeat(name: string): boolean {
    const key = slug(name);
    return ((this.actor().itemTypes?.feat ?? []) as Any[]).some((feat) => String(feat.slug ?? '') === key);
  }

  private freeSlot(groupId: string, level: number): string | null {
    const group = this.actor().feats?.get(groupId);
    for (const slot of (group?.feats ?? []) as Any[]) {
      if (typeof slot.id === 'string' && !slot.feat && Number(slot.level) === level) return slot.id;
    }
    // Ячейки нужного уровня нет — подходит любая свободная того же или ниже.
    for (const slot of (group?.feats ?? []) as Any[]) {
      if (typeof slot.id === 'string' && !slot.feat && Number(slot.level) <= level) return slot.id;
    }
    return null;
  }

  // «Выданные» черты — после всех остальных: Pathbuilder пишет «выданной» и черту, которую дала другая черта
  // («Знания тэнгу» → «Дополнительные знания»); к тому времени она уже есть, и второй копии не будет.
  private async feats(): Promise<void> {
    const outsideFeat = (type: string): number => Number(/awarded|mythic/i.test(type));
    const list = (this.pb.feats ?? [])
      .map((feat) => ({ name: String(feat[0] ?? ''), choice: typeof feat[1] === 'string' ? feat[1] : null, type: String(feat[2] ?? ''), level: Number(feat[3] ?? 1) || 1, slot: String(feat[4] ?? ''), mode: String(feat[5] ?? '') }))
      .filter((feat) => feat.name && feat.type !== 'Heritage')
      .sort((a, b) => outsideFeat(a.type) - outsideFeat(b.type) || a.level - b.level || Number(a.mode === 'childChoice') - Number(b.mode === 'childChoice'));
    try {
      for (const feat of list) {
        this.currentLevel = feat.level;
        if (this.hasFeat(feat.name)) continue;
        const entry = this.find('feat', [feat.name]);
        const outside = /awarded/i.test(feat.type) || /mythic/i.test(feat.type);
        if (!entry) {
          await this.placeholder(feat.name, outside ? (/mythic/i.test(feat.type) ? 'мифическая черта' : 'выдана Ведущим') : feat.type);
          continue;
        }
        if (outside) {
          await this.run({ type: 'bonusFeat', uuid: entry.uuid }, entry.name);
          continue;
        }
        const group = /free archetype/i.test(feat.slot) ? 'archetype' : /^ancestry/i.test(feat.type) ? 'ancestry' : /^skill/i.test(feat.type) ? 'skill' : /^general/i.test(feat.type) ? 'general' : 'class';
        if (group === 'archetype' && this.freeArchetypeOff) {
          if (await this.run({ type: 'bonusFeat', uuid: entry.uuid }, entry.name)) this.note('feat', entry.name, 'свободный архетип в кампании выключен — черта стоит вне ячеек');
          continue;
        }
        const slotId = feat.mode === 'childChoice' ? null : this.freeSlot(group, feat.level);
        if (slotId) {
          this.pickedSkillsInItem.clear();
          this.currentCreatingUuid = entry.uuid;
          try {
            if ((await this.api.build(this.id, { type: 'feat', groupId: group, slotId, uuid: entry.uuid })).ok) continue;
          } finally {
            this.currentCreatingUuid = null;
          }
        }
        if (this.hasFeat(feat.name)) continue;
        // Ячейки нет (черту дала особенность класса или другая черта) — вне ячеек, чтобы не потерялась.
        if (await this.run({ type: 'bonusFeat', uuid: entry.uuid }, entry.name)) this.note('feat', entry.name, 'подходящей ячейки нет — стоит вне ячеек');
      }
    } finally {
      this.currentLevel = 1;
    }
  }

  /** Черта, которой нет в библиотеке: заглушка вне ячеек с названием из файла . */
  private async placeholder(name: string, kind: string): Promise<void> {
    await this.api.serial(async () => {
      await this.actor().createEmbeddedDocuments('Item', [
        {
          type: 'feat',
          name,
          img: 'systems/pf2e/icons/default-icons/feat.svg',
          system: { category: 'bonus', level: { value: 0 }, traits: { value: [], rarity: 'common' }, description: { value: `<p>Из Pathbuilder: ${kind}. В библиотеке такой черты нет — её правила не считаются.</p>` }, rules: [] },
          flags: { lodge: { custom: true, fromPathbuilder: true } },
        },
      ]);
    });
    this.note('feat', name, `${kind}: в библиотеке нет — записана заглушкой вне ячеек`);
  }

  private async languages(): Promise<void> {
    const known = G.CONFIG.PF2E.languages ?? {};
    const actor = this.actor();
    const granted = new Set<string>((actor.system.build?.languages?.granted ?? []).map((item: Any) => String(item.slug)));
    for (const name of this.pb.languages ?? []) {
      if (/none selected/i.test(name)) continue;
      const key = slug(name);
      if (!(key in known)) {
        this.note('language', name, 'такого языка нет в правилах');
        continue;
      }
      if (granted.has(key) || (actor._source.system.details?.languages?.value ?? []).includes(key)) continue;
      await this.run({ type: 'language', slug: key, value: true }, name);
    }
  }

  /** Ранги навыков и знаний — как в файле: свободные навыки 1 уровня, повышения по уровням, остальное «как есть». */
  private async skills(): Promise<void> {
    const proficiencies = this.pb.proficiencies ?? {};
    const targets: Record<string, number> = {};
    for (const skill of Object.keys(G.CONFIG.PF2E.skills ?? {})) {
      const value = Number(proficiencies[skill] ?? 0) || 0;
      targets[skill] = Math.max(0, Math.min(4, Math.round(value / 2)));
    }
    // Знания: те, что дали предыстория и черты, уже есть; недостающие — новые знания.
    await this.api.serial(async () => {
      const actor = this.actor();
      const used = new Set<string>();
      const wanted = (this.pb.lores ?? []).map(([name, value]) => ({ name: String(name), rank: Math.max(1, Math.min(4, Math.round(Number(value) / 2))) }));
      const unmatched: { name: string; rank: number }[] = [];
      // Сначала по названию: «Hunting» → «Hunting Lore».
      for (const item of wanted) {
        const key = slug(item.name);
        // Знание, которое черта даёт правилом системы («Знания тэнгу» → навык «tengu-lore»): ранг ставит само правило.
        if (actor.system?.skills?.[`${key}-lore`] && !((actor.itemTypes?.lore ?? []) as Any[]).some((entry) => slug(entry.name) === `${key}-lore`)) continue;
        const lore = ((actor.itemTypes?.lore ?? []) as Any[]).find((entry) => !used.has(entry.id) && (slug(entry.name) === key || slug(entry.name).startsWith(`${key}-`) || slug(entry.name).endsWith(`-${key}`) || slug(entry.name).includes(key)));
        if (lore) {
          used.add(lore.id);
          targets[`lore:${lore.id}`] = item.rank;
        } else unmatched.push(item);
      }
      // Знание предыстории или черты переведено («Знания предсказания будущего»), а в файле оно по-английски
      // («Fortune-Telling»): не узнанное по названию знание из файла — это уже имеющееся знание, а не новое.
      for (const item of unmatched) {
        const lores = ((actor.itemTypes?.lore ?? []) as Any[]).filter((entry) => !used.has(entry.id) && entry.flags?.lodge?.buildPick !== true);
        let lore = lores.find((entry) => typeof entry.flags?.lodge?.backgroundLore === 'string');
        // Заготовка «Дополнительных знаний» получает название знания из файла.
        const placeholder = lore ? null : lores.find((entry) => typeof entry.flags?.lodge?.featLore === 'string');
        if (placeholder) await placeholder.update({ name: `${item.name} Lore` });
        lore ??= placeholder ?? lores[0];
        if (!lore) {
          [lore] = await actor.createEmbeddedDocuments('Item', [{ type: 'lore', name: `${item.name} Lore`, img: 'systems/pf2e/icons/default-icons/lore.svg', system: { proficient: { value: 1 } }, flags: { lodge: { buildPick: true } } }]);
        }
        if (lore) {
          used.add(lore.id);
          targets[`lore:${lore.id}`] = item.rank;
        }
      }
    });
    await this.api.serial(() => adoptSkillRanks(this.actor(), targets));
  }

  // --- Снаряжение ---

  /**
   * Вещи, которые при сборке выдали черты и особенности (клановый кинжал, «Зелёное оружие»): uuid из
   * библиотеки → id вещей у персонажа. Вещь из файла с тем же uuid занимает выданную, а не создаётся второй;
   * выданное, чего в файле нет, в конце убирается: файл Pathbuilder — полный список вещей персонажа.
   */
  private granted = new Map<string, string[]>();

  private collectGranted(): void {
    this.granted.clear();
    for (const item of this.actor()?.items ?? []) {
      if (!item.isOfType?.('physical') || !item.flags?.pf2e?.grantedBy) continue;
      const uuid = String(item._stats?.compendiumSource ?? item.sourceId ?? '');
      if (!uuid) continue;
      this.granted.set(uuid, [...(this.granted.get(uuid) ?? []), item.id]);
    }
  }

  private async dropUnlistedGranted(): Promise<void> {
    const actor = this.actor();
    const ids: string[] = [];
    for (const list of this.granted.values()) ids.push(...list);
    this.granted.clear();
    for (const id of ids) {
      const item = actor?.items?.get(id);
      if (!item) continue;
      const granter = actor.items.get(item.flags?.pf2e?.grantedBy?.id ?? '');
      this.note('item', item.name, `выдано ${granter ? `«${granter.name}»` : 'особенностью'}, но в файле этой вещи нет — убрано${granter ? '; если нужна — выбери в конструкторе: «Основа» → «Выборы»' : ''}`);
    }
    const present = ids.filter((id) => actor?.items?.get(id));
    if (present.length) await this.api.serial(() => actor.deleteEmbeddedDocuments('Item', present));
  }

  private async inventory(): Promise<void> {
    this.collectGranted();
    const containers = new Map<string, string>();
    const entries = (this.pb.equipment ?? []).map((row) => ({ name: String(row[0] ?? ''), qty: Math.max(1, Math.trunc(Number(row[1] ?? 1)) || 1), container: typeof row[2] === 'string' && row[2] !== 'Invested' ? row[2] : null }));
    // Сначала сумки: в них кладётся остальное.
    for (const [id, container] of Object.entries(this.pb.equipmentContainers ?? {})) {
      const index = entries.findIndex((entry) => !entry.container && entry.name === container.containerName);
      if (index < 0) continue;
      const created = await this.addItem(entries[index]!.name, 1, null);
      entries.splice(index, 1);
      if (created) containers.set(id, created);
    }
    for (const entry of entries) await this.addItem(entry.name, entry.qty, entry.container ? (containers.get(entry.container) ?? null) : null);
    for (const weapon of this.pb.weapons ?? []) await this.weapon(weapon);
    for (const armor of this.pb.armor ?? []) await this.armorItem(armor);
    await this.dropUnlistedGranted();
    const money = this.pb.money ?? {};
    // Монеты — по достоинствам, как в файле, а не одной суммой в золотых.
    const coin = (value: unknown): number => Math.max(0, Math.trunc(Number(value ?? 0) || 0));
    await this.run({ type: 'setCoins', coins: { pp: coin(money.pp), gp: coin(money.gp), sp: coin(money.sp), cp: coin(money.cp) } }, 'Монеты');
  }

  /** Предмет из библиотеки по английскому названию; свитки и палочки — по заклинанию. Возвращает id. */
  private async addItem(name: string, quantity: number, containerId: string | null, patch: (source: Any) => void = () => undefined): Promise<string | null> {
    let source: Any = null;
    const scroll = /^Scroll of (.+?)(?: \((?:Rank |Level )?(\d+)\w*\))?$/i.exec(name);
    const wand = /^Wand of (.+?)(?: \((?:Rank |Level )?(\d+)\w*(?:-Rank)?\))?$/i.exec(name);
    const entry = this.find('equipment', [name]);
    const grantedId = entry ? this.granted.get(entry.uuid)?.shift() : undefined;
    const existing = grantedId ? this.actor()?.items?.get(grantedId) : null;
    if (existing) {
      // Эту вещь уже выдала черта или особенность: берём её, а не кладём вторую.
      const stub: Any = { type: existing.type, system: { quantity, ...(containerId ? { containerId } : {}) } };
      patch(stub);
      await this.api.serial(() => existing.update({ system: stub.system }));
      return existing.id as string;
    }
    if (entry) {
      const document = G.fromUuidSync(entry.uuid);
      source = document?.toObject() ?? null;
      if (source) source._stats = { ...(source._stats ?? {}), compendiumSource: entry.uuid };
    } else if (scroll || wand) {
      source = await this.spellItem(scroll ? 'scroll' : 'wand', (scroll ?? wand)![1]!, Number((scroll ?? wand)![2] ?? 0) || null);
    }
    if (!source) {
      this.note('item', name, 'нет в библиотеке — не перенесено');
      return null;
    }
    delete source._id;
    source.system = { ...(source.system ?? {}), quantity };
    if (containerId) source.system.containerId = containerId;
    if ((source.system?.traits?.value ?? []).includes('invested') && source.system?.equipped) source.system.equipped = { ...source.system.equipped, carryType: 'worn', invested: true };
    patch(source);
    return this.api.serial(async () => {
      const [created] = await this.actor().createEmbeddedDocuments('Item', [source]);
      return created?.id ?? null;
    });
  }

  /** Свиток или палочка с заклинанием: заготовка системы нужного ранга + само заклинание. */
  private async spellItem(type: 'scroll' | 'wand', spellName: string, rank: number | null): Promise<Any> {
    const spell = this.find('spell', [spellName]);
    if (!spell) return null;
    const document = G.fromUuidSync(spell.uuid);
    if (!document) return null;
    const castRank = Math.max(Number(document.system?.level?.value ?? 1) || 1, rank ?? 0);
    const template = G.CONFIG.PF2E.spellcastingItems?.[type]?.compendiumUuids?.[castRank];
    const base = template ? G.fromUuidSync(template) : null;
    if (!base) return null;
    const source = base.toObject();
    const spellSource = document.toObject();
    spellSource.system.location = { value: null, heightenedLevel: castRank };
    source.name = `${type === 'scroll' ? 'Свиток' : 'Палочка'}: ${document.name} (${castRank} ранг)`;
    source.system.spell = spellSource;
    source.system.traits = { ...(source.system.traits ?? {}), value: [...new Set([...(source.system.traits?.value ?? []), ...(spellSource.system?.traits?.traditions ?? [])])] };
    source._stats = { ...(source._stats ?? {}), compendiumSource: spell.uuid };
    return source;
  }

  private material(text: string | null | undefined, gradeHint?: string | null): { type: string; grade: string } | null {
    if (!text) return null;
    const match = /^(.+?)\s*\((.+?)\)$/.exec(text.trim());
    const rawType = slug(match ? match[1] : text);
    const type = MATERIAL_ALIASES[rawType] ?? rawType;
    if (!(type in (G.CONFIG.PF2E.preciousMaterials ?? {}))) return null;
    const rawGrade = match ? match[2] : gradeHint;
    const parsedGrade = rawGrade ? slug(rawGrade).replace(/-grade$/, '') : '';
    let grade = ['low', 'standard', 'high'].includes(parsedGrade) ? parsedGrade : '';
    if (!grade) {
      const matTable = G.__PF2E_EXTRA__?.MATERIAL_DATA?.armor?.[type] ?? G.__PF2E_EXTRA__?.MATERIAL_DATA?.weapon?.[type];
      grade = matTable ? (['standard', 'low', 'high'].find((g) => g in matTable) ?? 'standard') : 'standard';
    }
    return { type, grade };
  }

  /** Выделяет материал и сорт из названия вроде «Cold Iron Buckler (Low-Grade)» или «Mithral Breastplate». */
  private splitMaterialName(name: string): { base: string; material: { type: string; grade: string } } | null {
    let work = name.trim();
    let gradeHint: string | null = null;
    const gradeMatch = /^(.+?)\s*\((low|standard|high)(?:[- ]grade)?\)$/i.exec(work);
    if (gradeMatch) {
      work = gradeMatch[1]!.trim();
      gradeHint = gradeMatch[2]!;
    }
    const candidates = [...Object.keys(G.CONFIG.PF2E.preciousMaterials ?? {}), ...Object.keys(MATERIAL_ALIASES)]
      .map((key) => ({ raw: key, target: MATERIAL_ALIASES[key] ?? key }))
      .sort((a, b) => b.raw.length - a.raw.length);
    const workSlug = slug(work);
    for (const { raw, target } of candidates) {
      if (!(target in (G.CONFIG.PF2E.preciousMaterials ?? {}))) continue;
      const rawSlug = slug(raw);
      if (!rawSlug || !workSlug.startsWith(`${rawSlug}-`)) continue;
      const pattern = new RegExp(`^${raw.replace(/-/g, '[-\\s]+')}\\s+(.+)$`, 'i');
      const m = pattern.exec(work);
      const base = m ? m[1]!.trim() : '';
      if (!base) continue;
      const material = this.material(target, gradeHint);
      if (material) return { base, material };
    }
    return null;
  }

  private resolvePropertyRune(rune: string, known: Record<string, unknown>): string | null {
    const kebab = slug(rune);
    if (!kebab) return null;
    const candidates: string[] = [];
    const remaster = REMASTER_PROPERTY_RUNES[kebab];
    if (remaster) candidates.push(remaster);
    const resMatch = /^energy-resistant-(greater-)?(acid|cold|electricity|fire)(-greater)?$/.exec(kebab);
    if (resMatch) {
      const elem = resMatch[2]!;
      const cap = `${elem[0]!.toUpperCase()}${elem.slice(1)}`;
      candidates.push(resMatch[1] || resMatch[3] ? `greater${cap}Resistant` : `${elem}Resistant`);
    }
    const toCamel = (text: string): string => text.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase());
    candidates.push(toCamel(kebab));
    const tierMatch = /^(.+)-(lesser|moderate|greater|major|true)$/.exec(kebab);
    if (tierMatch) candidates.push(toCamel(`${tierMatch[2]}-${tierMatch[1]}`));
    return candidates.find((key) => key in known) ?? null;
  }

  private propertyRunes(runes: string[] | undefined, kind: 'weapon' | 'armor'): string[] {
    const runeData = G.__PF2E_EXTRA__?.RUNE_DATA;
    const known =
      (kind === 'weapon' ? runeData?.weapon?.property : runeData?.armor?.property) ??
      (kind === 'weapon' ? G.CONFIG.PF2E.weaponPropertyRunes : G.CONFIG.PF2E.armorPropertyRunes) ??
      {};
    const result: string[] = [];
    for (const rune of runes ?? []) {
      const resolved = this.resolvePropertyRune(rune, known);
      if (resolved) result.push(resolved);
      else this.note(kind, rune, 'руна не узнана — не перенесена');
    }
    return result;
  }

  private async weapon(weapon: NonNullable<PbBuild['weapons']>[number]): Promise<void> {
    let entry = this.find('equipment', [weapon.name]);
    const parsed = entry ? null : this.splitMaterialName(weapon.name);
    if (!entry && parsed) entry = this.find('equipment', [parsed.base]);
    if (entry) {
      await this.addItem(entry.nameEn, Math.max(1, Number(weapon.qty ?? 1) || 1), null, (source) => {
        if (source.type !== 'weapon') return;
        source.system.runes = { ...(source.system.runes ?? {}), potency: Math.max(0, Math.min(4, Number(weapon.pot ?? 0) || 0)), striking: STRIKING[slug(weapon.str)] ?? 0, property: this.propertyRunes(weapon.runes, 'weapon') };
        const material = this.material(weapon.mat, weapon.grade) ?? parsed?.material ?? null;
        if (material) source.system.material = material;
      });
      return;
    }
    // Своё оружие : кость, тип урона и владение — как в файле.
    const die = String(weapon.die ?? '');
    const category = String(weapon.prof ?? '');
    if (!/^d(4|6|8|10|12)$/.test(die) || !['simple', 'martial', 'advanced', 'unarmed'].includes(category) || /bomb/i.test(weapon.name)) {
      this.note('weapon', weapon.name, 'нет в библиотеке и не похоже на оружие — не перенесено');
      return;
    }
    const natural = category === 'unarmed' || /beak|claw|jaw|fang|horn|tail|talon|tusk|wing|fist/i.test(weapon.name);
    const custom: CustomWeapon = { name: weapon.display || weapon.name, die: die as CustomWeapon['die'], damageType: DAMAGE[String(weapon.damageType ?? '').toUpperCase()] ?? 'bludgeoning', category: natural ? 'unarmed' : (category as CustomWeapon['category']) };
    if (await this.run({ type: 'customWeapon', weapon: custom }, weapon.name)) this.note('weapon', weapon.name, `в библиотеке нет — стало своим оружием: 1${die}, ${natural ? 'без оружия' : category}`);
  }

  private async armorItem(armor: NonNullable<PbBuild['armor']>[number]): Promise<void> {
    const names = [armor.name, `${armor.name} Armor`, armor.display ?? ''];
    let entry = this.find('equipment', names);
    const parsed = entry ? null : this.splitMaterialName(armor.name);
    if (!entry && parsed) {
      const bases = [parsed.base, `${parsed.base} Armor`];
      if (armor.prof === 'shield' && parsed.base.toLowerCase() === 'shield') {
        if (parsed.material.type === 'duskwood' || parsed.material.type === 'peachwood') bases.push('Wooden Shield', 'Steel Shield');
        else bases.push('Steel Shield', 'Wooden Shield');
      }
      entry = this.find('equipment', bases);
    }
    if (!entry) {
      this.note('armor', armor.name, 'нет в библиотеке — не перенесено');
      return;
    }
    const material = this.material(armor.mat, armor.grade) ?? parsed?.material ?? null;
    const createdId = await this.addItem(entry.nameEn, Math.max(1, Number(armor.qty ?? 1) || 1), null, (source) => {
      if (source.type === 'shield') {
        if (material) source.system.material = material;
        for (const rune of armor.runes ?? []) {
          const rSlug = slug(rune);
          const tier = Object.entries(REINFORCING).find(([label]) => rSlug.includes(label))?.[1];
          if (rSlug.includes('reinforcing') && tier) source.system.runes = { ...(source.system.runes ?? {}), reinforcing: tier };
          else this.note('armor', rune, 'руна не узнана — не перенесена');
        }
        if (armor.worn !== false) source.system.equipped = { ...(source.system.equipped ?? {}), carryType: 'held', handsHeld: 1 };
        return;
      }
      if (source.type !== 'armor') return;
      source.system.runes = { ...(source.system.runes ?? {}), potency: Math.max(0, Math.min(4, Number(armor.pot ?? 0) || 0)), resilient: RESILIENT[slug(armor.res)] ?? 0, property: this.propertyRunes(armor.runes, 'armor') };
      if (material) source.system.material = material;
      if (armor.worn !== false) source.system.equipped = { ...(source.system.equipped ?? {}), carryType: 'worn', inSlot: true };
    });
    // У щита из драгоценного материала или с упрочнением растёт max HP, но system.hp.value остаётся базовым (новый щит выглядит сломанным).
    if (entry.type === 'shield' && createdId) {
      await this.api.serial(async () => {
        const created = this.actor()?.items?.get(createdId);
        const maxHp = Number(created?.system?.hp?.max ?? 0) || 0;
        const curHp = Number(created?.system?.hp?.value ?? 0) || 0;
        if (created && maxHp > curHp) await created.update({ 'system.hp.value': maxHp });
      });
    }
  }

  // --- Заклинания ---

  private spellEntry(caster: NonNullable<PbBuild['spellCasters']>[number]): Any {
    const actor = this.actor();
    const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
    const kind = caster.innate ? 'innate' : caster.spellcastingType === 'spontaneous' ? 'spontaneous' : 'prepared';
    if (/font/i.test(caster.name)) return entries.find((entry) => entry.flags?.lodge?.role === 'font') ?? null;
    if (slug(caster.name) === slug(this.pb.class) || slug(caster.name) === slug(`${this.pb.class} spellcasting`)) {
      return entries.find((entry) => typeof entry.flags?.lodge?.classCasting === 'string' && entry.flags.lodge.role !== 'font') ?? null;
    }
    const archKey = this.archetypeDedicationForCaster(caster.name);
    if (archKey) {
      return entries.find((entry) => entry.flags?.lodge?.archetypeCasting === archKey) ?? null;
    }
    return entries.find((entry) => entry.flags?.lodge?.pathbuilder === caster.name && entry.system?.prepared?.value === kind) ?? null;
  }

  private archetypeDedicationForCaster(casterName: string): string | null {
    const norm = slug(casterName).replace(/-spellcasting$|-dedication$|-archetype$/g, '');
    const map: Record<string, string> = {
      animist: 'animist-dedication',
      bard: 'bard-dedication',
      cleric: 'cleric-dedication',
      druid: 'druid-dedication',
      magus: 'magus-dedication',
      necromancer: 'necromancer-dedication',
      oracle: 'oracle-dedication',
      psychic: 'psychic-dedication',
      sorcerer: 'sorcerer-dedication',
      summoner: 'summoner-dedication',
      witch: 'witch-dedication',
      wizard: 'wizard-dedication',
      captivator: 'captivator-dedication',
      'cathartic-mage': 'cathartic-mage-dedication',
      'eldritch-archer': 'eldritch-archer-dedication',
      'beast-gunner': 'beast-gunner-dedication',
      'hedge-mage': 'hedge-mage-dedication',
      'spellshot': 'spellshot-dedication',
      'bloodrager': 'bloodrager-dedication',
    };
    if (norm in map) {
      const ded = map[norm]!;
      const has = ((this.actor()?.itemTypes?.feat ?? []) as Any[]).some((f) => String(f.slug ?? '').toLowerCase() === ded);
      return has ? ded : null;
    }
    return null;
  }

  private async spells(): Promise<void> {
    for (const caster of this.pb.spellCasters ?? []) {
      const tradition = TRADITIONS.includes(caster.magicTradition as never) ? caster.magicTradition : 'arcane';
      const kind = caster.innate ? 'innate' : caster.spellcastingType === 'spontaneous' ? 'spontaneous' : 'prepared';
      await this.api.serial(async () => {
        let entry = this.spellEntry(caster);
        const actor = this.actor();
        const perDay = (caster.perDay ?? []).map((value) => Math.max(0, Math.trunc(Number(value) || 0)));
        if (!entry) {
          const archDed = !/font/i.test(caster.name) ? this.archetypeDedicationForCaster(caster.name) : null;
          [entry] = await actor.createEmbeddedDocuments('Item', [
            {
              type: 'spellcastingEntry',
              name: caster.name,
              img: 'systems/pf2e/icons/default-icons/spellcastingEntry.svg',
              system: { tradition: { value: tradition }, prepared: { value: kind, flexible: false }, ability: { value: attr(caster.ability) }, proficiency: { slug: '', value: Math.max(1, Math.round((Number(caster.proficiency) || 2) / 2)) }, showSlotlessLevels: { value: false }, slots: {} },
              flags: {
                lodge: {
                  pathbuilder: caster.name,
                  ...(/font/i.test(caster.name) ? { classCasting: 'cleric', role: 'font', slotsLevel: this.actor().level } : {}),
                  ...(archDed ? { archetypeCasting: archDed } : {}),
                },
              },
            },
          ]);
        }
        if (!entry) return;
        // Число ячеек — как в файле: Pathbuilder учитывает и то, чего нет в таблице класса.
        const slots: Json = {};
        for (let rank = 0; rank <= 10; rank++) {
          const max = perDay[rank] ?? 0;
          const before = entry._source.system.slots?.[`slot${rank}`];
          const prepared = kind === 'prepared' ? new Array(max).fill(null).map((_, index) => before?.prepared?.[index] ?? { id: null, expended: false }) : [];
          slots[`slot${rank}`] = { max, value: max, prepared };
        }
        if (kind !== 'innate') {
          const abilityVal = attr(caster.ability);
          await entry.update({
            'system.slots': G._replace(slots),
            'flags.lodge.slotsLevel': this.actor().level,
            'system.tradition.value': tradition,
            ...(abilityVal && !String(entry.system?.ability?.value ?? '').trim() ? { 'system.ability.value': abilityVal } : {}),
          });
        }
      });
      const entry = this.spellEntry(caster) ?? ((this.actor().itemTypes?.spellcastingEntry ?? []) as Any[]).find((item) => item.flags?.lodge?.pathbuilder === caster.name);
      if (!entry) continue;
      const prepared = (caster.prepared ?? []).some((group) => group.list?.length);
      const learned = new Map<string, string>();
      for (const group of caster.spells ?? []) {
        for (const name of group.list ?? []) {
          const key = `${name}|${kind === 'spontaneous' ? group.spellLevel : ''}`;
          if (learned.has(key)) continue;
          const found = this.find('spell', [name]);
          if (!found) {
            this.note('spell', name, 'нет в библиотеке — не перенесено');
            learned.set(key, '');
            continue;
          }
          const spell = await this.api.serial(() => learnSpell(this.actor(), entry.id, found.uuid, kind === 'spontaneous' ? group.spellLevel : null, { fromFile: true }).catch((error: Error) => (this.note('spell', name, error.message), null)));
          learned.set(key, spell?.id ?? '');
        }
      }
      if (kind !== 'prepared') continue;
      // Книга из файла: записанное сверх правил класса — «выучено» (найдено, куплено), не теряется.
      const extra = await this.api.serial(() => markBookOverflow(this.actor(), entry.id));
      if (extra > 0) this.note('spell', caster.name, `в книге из файла ${extra} заклинан${extra === 1 ? 'ие' : extra < 5 ? 'ия' : 'ий'} сверх счёта класса — отмечены «выучено сверх счёта»`);
      // Подготовленное: из списка «prepared», а если его нет — то, что записано по рангам, по порядку в ячейки.
      for (const group of prepared ? (caster.prepared ?? []) : (caster.spells ?? [])) {
        let index = 0;
        for (const name of group.list ?? []) {
          const spellId = learned.get(`${name}|`);
          if (!spellId) continue;
          const rank = Math.max(0, Math.min(10, Math.trunc(Number(group.spellLevel) || 0)));
          const ok = await this.api.serial(() => prepareSlot(this.actor(), entry.id, rank, index, { itemId: spellId }).then(() => true).catch(() => false));
          if (ok) index++;
        }
      }
    }
    // Фокусные заклинания: в запись фокуса (особенности могли уже дать их сами).
    for (const [tradition, byAbility] of Object.entries(this.pb.focus ?? {})) {
      for (const [abilityKey, data] of Object.entries(byAbility ?? {})) {
        for (const name of [...(data.focusCantrips ?? []), ...(data.focusSpells ?? [])]) {
          if (((this.actor().itemTypes?.spell ?? []) as Any[]).some((spell) => String(spell.slug) === slug(name))) continue;
          const found = this.find('spell', [name]);
          if (!found) {
            this.note('spell', name, 'фокусное: нет в библиотеке — не перенесено');
            continue;
          }
          await this.api.serial(async () => {
            const actor = this.actor();
            let focus = ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).find((entry) => entry.system?.prepared?.value === 'focus');
            if (!focus) {
              await addSpellEntry(actor, 'focus', TRADITIONS.includes(tradition as never) ? tradition : 'divine', attr(abilityKey));
              focus = ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).find((entry) => entry.system?.prepared?.value === 'focus');
            }
            if (focus) await learnSpell(actor, focus.id, found.uuid).catch((error: Error) => this.note('spell', name, error.message));
          });
        }
      }
    }
    const points = Math.trunc(Number(this.pb.focusPoints ?? 0) || 0);
    if (points > 0) {
      await this.api.serial(async () => {
        const actor = this.actor();
        const max = Number(actor.system.resources?.focus?.max ?? 0) || 0;
        const source = Number(actor._source.system.resources?.focus?.max ?? 0) || 0;
        const changes: Json = { 'system.resources.focus.value': points };
        if (max < points) changes['system.resources.focus.max'] = source + (points - max);
        await actor.update(changes);
      });
    }
    for (const name of this.pb.rituals ?? []) {
      const found = this.find('spell', [name]);
      if (!found) this.note('spell', name, 'ритуал: нет в библиотеке — не перенесено');
      else await this.api.serial(() => learnRitual(this.actor(), found.uuid).catch((error: Error) => this.note('spell', name, error.message)));
    }
  }

  private async details(): Promise<void> {
    await this.api.serial(async () => {
      const changes: Json = {};
      if (this.pb.age) changes['system.details.age.value'] = String(this.pb.age);
      if (this.pb.gender) changes['system.details.gender.value'] = String(this.pb.gender);
      if (Object.keys(changes).length) await this.actor().update(changes);
    });
    for (const familiar of this.pb.familiars ?? []) {
      const famName = String(familiar.name ?? 'Фамильяр').trim() || 'Фамильяр';
      if (!this.api.addCompanion) {
        this.note('familiar', famName, 'создание спутников не подключено');
        continue;
      }
      let specificUuid: string | null = null;
      if (familiar.specific) {
        const specMatch = this.api.catalog.list({ kind: 'specific-familiar', namesEn: [String(familiar.specific)] })[0];
        if (specMatch) specificUuid = specMatch.uuid;
        else this.note('familiar', famName, `особый фамильяр «${familiar.specific}» не найден в библиотеке`);
      }
      const allFamAbilities = this.api.catalog.list({ kind: 'familiar-ability' });
      const abilityUuids: string[] = [];
      for (const rawAbility of familiar.abilities ?? []) {
        const want = String(rawAbility).trim().toLowerCase();
        const noParen = want.replace(/\s*\([^)]*\)\s*$/, '').trim();
        const match =
          allFamAbilities.find((e) => e.nameEn.toLowerCase() === want) ??
          allFamAbilities.find((e) => e.nameEn.toLowerCase() === noParen) ??
          allFamAbilities.find((e) => e.nameEn.toLowerCase().startsWith(noParen));
        if (match) abilityUuids.push(match.uuid);
        else this.note('familiar', famName, `способность фамильяра «${rawAbility}» не найдена в библиотеке`);
      }
      try {
        const compId = await this.api.addCompanion(this.id, { kind: 'familiar', name: famName, specificUuid, abilityUuids });
        this.companionIds.push(compId);
      } catch (error) {
        this.note('familiar', famName, `не создался: ${(error as Error).message}`);
      }
    }
    for (const pet of this.pb.pets ?? []) {
      const petName = String(pet.name ?? 'Спутник').trim() || 'Спутник';
      if (!this.api.addCompanion) {
        this.note('familiar', petName, 'создание спутников не подключено');
        continue;
      }
      const petType = String(pet.type ?? '');
      const kind: CompanionKind = /eidolon/i.test(petType) ? 'eidolon' : /construct/i.test(petType) ? 'construct' : 'animal';
      const searchName = String(pet.specific || pet.animal || pet.type || petName).trim().toLowerCase();
      let subtypeUuid: string | null = null;
      if (kind === 'animal') {
        const list = this.api.catalog.list({ kind: 'companion-animal' });
        subtypeUuid = (list.find((e) => e.nameEn.toLowerCase() === searchName) ?? list.find((e) => searchName.includes(e.nameEn.toLowerCase())))?.uuid ?? null;
      } else if (kind === 'eidolon') {
        const list = this.api.catalog.list({ kind: 'companion-eidolon' });
        subtypeUuid = (list.find((e) => e.nameEn.toLowerCase() === searchName) ?? list.find((e) => searchName.includes(e.nameEn.toLowerCase())))?.uuid ?? null;
      }
      const stage: CompanionStage = pet.indomitable ? 'indomitable' : pet.savage ? 'savage' : pet.nimble ? 'nimble' : pet.mature ? 'mature' : kind === 'eidolon' ? 'standard' : 'young';
      try {
        const compId = await this.api.addCompanion(this.id, { kind, name: petName, subtypeUuid, stage });
        this.companionIds.push(compId);
      } catch (error) {
        this.note('familiar', petName, `не создался: ${(error as Error).message}`);
      }
    }
  }

  /** Сверка с итогами Pathbuilder: атрибуты и КБ. Расхождения — в отчёт. */
  private compare(): void {
    const actor = this.actor();
    const scores = this.pb.abilities;
    if (scores) {
      for (const key of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
        const want = Math.floor(((Number(scores[key]) || 10) - 10) / 2);
        const have = Number(actor.abilities?.[key]?.mod ?? 0) || 0;
        if (want !== have) this.note('check', G.game.i18n.localize(G.CONFIG.PF2E.abilities?.[key] ?? key), `в Pathbuilder ${want >= 0 ? '+' : ''}${want}, получилось ${have >= 0 ? '+' : ''}${have}`);
      }
    }
    const ac = Number(this.pb.acTotal?.acTotal ?? 0) || 0;
    const have = Number(actor.system?.attributes?.ac?.value ?? 0) || 0;
    if (ac && have && ac !== have) {
      const worn = actor.wornArmor;
      const needsInvest = Boolean(worn && worn.isInvested === false && (Number(worn.system?.runes?.potency ?? 0) > 0 || Number(worn.system?.runes?.resilient ?? 0) > 0));
      const hint = needsInvest ? 'проверь доспех и щит — доспех с рунами нужно вложить на листе' : 'проверь доспех и щит';
      this.note('check', 'КБ', `в Pathbuilder ${ac}, получилось ${have} (${hint})`);
    }
    const hp = this.pb.attributes;
    if (hp && scores) {
      const con = Math.floor(((Number(scores.con) || 10) - 10) / 2);
      const level = Number(this.pb.level) || 1;
      const want = (Number(hp.ancestryhp) || 0) + ((Number(hp.classhp) || 0) + (Number(hp.bonushpPerLevel) || 0) + con) * level + (Number(hp.bonushp) || 0);
      const max = Number(actor.system?.attributes?.hp?.max ?? 0) || 0;
      if (want > 0 && max && want !== max) this.note('check', 'Здоровье', `в Pathbuilder ${want}, получилось ${max} (черты вроде «Живучести» Pathbuilder может считать иначе)`);
    }
    // Ранги навыков, Восприятия и спасбросков.
    const proficiencies = this.pb.proficiencies ?? {};
    const rankOf = (value: unknown): number => Math.max(0, Math.min(4, Math.round((Number(value) || 0) / 2)));
    const checks: [string, string, number][] = [
      ['perception', 'Восприятие', Number(actor.system?.perception?.rank ?? 0) || 0],
      ['fortitude', 'Стойкость', Number(actor.system?.saves?.fortitude?.rank ?? 0) || 0],
      ['reflex', 'Рефлекс', Number(actor.system?.saves?.reflex?.rank ?? 0) || 0],
      ['will', 'Воля', Number(actor.system?.saves?.will?.rank ?? 0) || 0],
    ];
    for (const skill of Object.keys(G.CONFIG.PF2E.skills ?? {})) checks.push([skill, G.game.i18n.localize(G.CONFIG.PF2E.skills[skill]?.label ?? G.CONFIG.PF2E.skills[skill] ?? skill), Number(actor.system?.skills?.[skill]?.rank ?? 0) || 0]);
    const ranks = ['не обучен', 'обучен', 'эксперт', 'мастер', 'легенда'];
    for (const [key, label, have] of checks) {
      if (!(key in proficiencies)) continue;
      const want = rankOf(proficiencies[key]);
      if (want !== have) this.note('check', label, `в Pathbuilder «${ranks[want]}», получилось «${ranks[have]}»`);
    }
  }
}

/** Собирает персонажа по файлу Pathbuilder. Возвращает id персонажа, id спутников и отчёт импорта. */
export async function importPathbuilder(api: ImportApi, file: unknown): Promise<{ actorId: string; companionIds: string[]; report: ImportNote[] }> {
  if (!isPathbuilderFile(file)) throw new Error('Это не файл Pathbuilder: нет класса и родословной');
  const importer = new Importer(api, file.build);
  api.setAnswerer((prompt, item, choices, itemSlug) => importer.answer(prompt, item, choices, itemSlug));
  try {
    const actorId = await importer.start();
    return { actorId, companionIds: importer.companionIds, report: importer.notes };
  } finally {
    api.setAnswerer(null);
  }
}
