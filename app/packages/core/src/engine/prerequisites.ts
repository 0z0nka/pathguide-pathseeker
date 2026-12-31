/**
 * Проверка предпосылок черт.
 *
 * В данных PF2e предпосылки записаны текстом («trained in Athletics», «Strength +2», «Shield Block»),
 * и сама система их не проверяет. Здесь текст разбирается на требования трёх видов:
 *  - «met» — выполнено;
 *  - «unmet» — точно не выполнено: в строгом конструкторе такую черту взять нельзя ;
 *  - «unknown» — программа не смогла понять требование: решает человек, взять черту можно.
 *
 * Разбирается английский текст: он единообразнее перевода. Чего разбор не понял, не угадывается.
 */

export type PrerequisiteStatus = 'met' | 'unmet' | 'unknown';

/** Что проверке нужно знать о персонаже. Собирается в builder.ts из актёра системы. */
export interface PrerequisiteContext {
  level: number;
  /** Ранг навыка по служебному имени: 0 — не обучен … 4 — легенда. Знания — «lore» (любое) и «<название>-lore». */
  skillRank(slug: string): number;
  /** Наибольший ранг среди всех навыков. */
  bestSkillRank(): number;
  /** Модификатор атрибута: str, dex, con, int, wis, cha. */
  attribute(slug: string): number;
  /** Ранг владения: perception, fortitude, reflex, will, доспехи (light, medium, heavy, unarmored), оружие (simple, martial, advanced, unarmed), spellcasting, class-dc. */
  proficiency(slug: string): number | null;
  /** Есть ли у персонажа запись с таким служебным именем: черта, особенность, наследие, родословная, класс, предыстория, действие, заклинание, божество. */
  has(slug: string): boolean;
  /** Есть ли в библиотеке запись с таким именем: тогда «нет у персонажа» — точный ответ, а не догадка. */
  knows(slug: string): boolean;
  /** Признаки персонажа: родословная и то, чем он считается (elf, human, humanoid…). */
  traits: Set<string>;
  senses: Set<string>;
  /** Колдовство: ячейки, фокус, обычаи. */
  spellcasting: { slots: boolean; focus: boolean; any: boolean; traditions: Set<string> };
  /** Ограничение HP класса за уровень (например, 8 или 10 для черт «Стойкость» мультиклассов). */
  classHp?: number | null;
  /** Традиции, выбранные для наследия крови, покровителя ведьмы или эйдолона. */
  bloodlineTradition?: string | null;
  patronTradition?: string | null;
  eidolonTradition?: string | null;
  hasFamiliar?: boolean;
  hasCompanion?: boolean;
  hasRitual?: boolean;
  hasSpellcastingClassFeature?: boolean;
  deity: string | null;
}

const RANKS: Record<string, number> = { untrained: 0, trained: 1, expert: 2, master: 3, legendary: 4 };
const ATTRIBUTES: Record<string, string> = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const SKILLS = new Set(['acrobatics', 'arcana', 'athletics', 'crafting', 'deception', 'diplomacy', 'intimidation', 'medicine', 'nature', 'occultism', 'performance', 'religion', 'society', 'stealth', 'survival', 'thievery']);
const RECALL_SKILLS = ['arcana', 'crafting', 'medicine', 'nature', 'occultism', 'religion', 'society'];
const PROFICIENCIES: Record<string, string> = {
  perception: 'perception',
  fortitude: 'fortitude',
  'fortitude saves': 'fortitude',
  'fortitude saving throws': 'fortitude',
  reflex: 'reflex',
  'reflex saves': 'reflex',
  'reflex saving throws': 'reflex',
  will: 'will',
  'will saves': 'will',
  'will saving throws': 'will',
  'light armor': 'light',
  'medium armor': 'medium',
  'heavy armor': 'heavy',
  'unarmored defense': 'unarmored',
  'simple weapons': 'simple',
  'martial weapons': 'martial',
  'advanced weapons': 'advanced',
  'unarmed attacks': 'unarmed',
};

export function sluggifyText(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function strip(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.;]+$/, '')
    .replace(/\s+/g, ' ');
}

/** «a, b, or c» / «a or b» / «a and b» → части. */
function splitList(text: string): string[] {
  return text
    .split(/\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function combine(statuses: PrerequisiteStatus[], mode: 'any' | 'all'): PrerequisiteStatus {
  if (statuses.length === 0) return 'unknown';
  if (mode === 'any') {
    if (statuses.includes('met')) return 'met';
    return statuses.includes('unknown') ? 'unknown' : 'unmet';
  }
  if (statuses.includes('unmet')) return 'unmet';
  return statuses.includes('unknown') ? 'unknown' : 'met';
}

const TRADITION_SKILL: Record<string, string> = {
  arcane: 'arcana',
  divine: 'religion',
  occult: 'occultism',
  primal: 'nature',
};

/** Ранг в навыке, знании или владении; null — не понял, о чём речь. */
function rankOf(subject: string, context: PrerequisiteContext): number | null {
  const whole = subject.replace(/^(?:the|a|an) /, '');
  if (/^(?:at least one|any|one|a)? ?skill$/.test(whole)) return context.bestSkillRank();
  if (/^(?:at least one|any|one|a)? ?lore(?: skill)?$/.test(whole)) return context.skillRank('lore');
  // «Навык с действием Вспомнить информацию»: по правилам это эти семь и любое знание.
  if (/^(?:at least one |any )?skill (?:with|that has) the recall knowledge action$/.test(whole) || /^(?:a |any )?recall knowledge skill$/.test(whole)) {
    return Math.max(context.skillRank('lore'), ...RECALL_SKILLS.map((slug) => context.skillRank(slug)));
  }
  if (/^(?:light, medium, or heavy armor|any (?:kind of )?armor)$/.test(whole)) {
    return Math.max(context.proficiency('light') ?? 0, context.proficiency('medium') ?? 0, context.proficiency('heavy') ?? 0);
  }
  if (/^(?:any (?:kind of )?)?weapons?(?: or unarmed attacks?)?$/.test(whole)) {
    return Math.max(context.proficiency('simple') ?? 0, context.proficiency('martial') ?? 0, context.proficiency('advanced') ?? 0, context.proficiency('unarmed') ?? 0);
  }
  if (/^the skill associated with your patron'?s tradition$/.test(whole)) {
    const sk = context.patronTradition ? TRADITION_SKILL[context.patronTradition] : null;
    return sk ? context.skillRank(sk) : null;
  }
  if (/^the skill associated with your eidolon'?s tradition$/.test(whole)) {
    const sk = context.eidolonTradition ? TRADITION_SKILL[context.eidolonTradition] : null;
    return sk ? context.skillRank(sk) : null;
  }
  if (/^the skill associated with your bloodline'?s tradition$/.test(whole)) {
    const sk = context.bloodlineTradition ? TRADITION_SKILL[context.bloodlineTradition] : null;
    return sk ? context.skillRank(sk) : null;
  }
  const name = whole.replace(/ skill$/, '');
  if (SKILLS.has(name)) return context.skillRank(name);
  if (name in PROFICIENCIES) return context.proficiency(PROFICIENCIES[name]!);
  const lore = /^(.+) lore$/.exec(name);
  if (lore) return context.skillRank(`${sluggifyText(lore[1]!)}-lore`);
  return null;
}

function checkRank(rank: number, subjects: string, mode: 'any' | 'all', context: PrerequisiteContext): PrerequisiteStatus {
  const ranked: PrerequisiteStatus[] = [];
  // «trained in Nature, Charisma +1»: после навыка в той же строке идёт отдельное требование — оно обязательно.
  const separate: PrerequisiteStatus[] = [];
  for (const part of splitList(subjects)) {
    const actual = rankOf(part, context);
    if (actual !== null) ranked.push(actual >= rank ? 'met' : 'unmet');
    else if (/^(?:strength|dexterity|constitution|intelligence|wisdom|charisma) \+?\d+$/.test(part)) separate.push(checkSingle(part, context));
    else ranked.push('unknown');
  }
  return combine([combine(ranked, mode), ...separate], 'all');
}

const CHOICE_WORDS = / (?:muse|racket|hybrid study|order|instinct|innovation|methodology|cause|mystery|doctrine|bloodline|research field|way|implement|conscious mind|subconscious mind|hunter's edge|style)$/;

/** Имя записи: есть у персонажа — выполнено; нет, но такая запись существует — не выполнено; иначе — не понял. */
function checkName(name: string, context: PrerequisiteContext): PrerequisiteStatus {
  const cleaned = name
    .replace(/^(?:an?|the) /, '')
    .replace(/ (?:class feature|feat|heritage|ancestry|background|action|trait|spell)$/, '')
    .replace(/^(?:ability to cast|you can cast the|you can cast) (.+?)(?: cantrip| spell)?$/, '$1');
  // «Enigma muse», «thief racket», «leaf order»: выбор внутри класса в библиотеке записан то с этим словом, то без него.
  const bare = cleaned.replace(CHOICE_WORDS, '');
  const candidates = [...new Set([name, cleaned, bare])].map((candidate) => sluggifyText(candidate)).filter(Boolean);
  for (const slug of candidates) if (context.has(slug) || context.traits.has(slug)) return 'met';
  for (const slug of candidates) if (context.knows(slug)) return 'unmet';
  return 'unknown';
}

function checkSingle(text: string, context: PrerequisiteContext): PrerequisiteStatus {
  // Стойкость мультиклассов: «class granting no more Hit Points per level than 8/10 + your Constitution modifier».
  const resiliency = /class granting no more hit points per level than (\d+)/.exec(text);
  if (resiliency) {
    if (context.classHp === null || context.classHp === undefined) return 'unknown';
    return context.classHp <= Number(resiliency[1]) ? 'met' : 'unmet';
  }

  // Точная проверка традиции крови для Expert/Master Sorcerer Spellcasting.
  const bloodlineRank = /^(trained|expert|master|legendary) in arcana, nature, occultism, or religion, depending on bloodline$/.exec(text);
  if (bloodlineRank && context.bloodlineTradition) {
    const sk = TRADITION_SKILL[context.bloodlineTradition];
    if (sk) return context.skillRank(sk) >= RANKS[bloodlineRank[1]!]! ? 'met' : 'unmet';
  }

  // Владение оружием/бронёй: «expert proficiency in a weapon», «trained in light, medium, or heavy armor».
  const weaponProf = /^(trained|expert|master|legendary) (?:proficiency )?in (?:a |any (?:kind of )?)?weapons?(?: or unarmed attacks?)?$/.exec(text);
  if (weaponProf) {
    const best = Math.max(context.proficiency('simple') ?? 0, context.proficiency('martial') ?? 0, context.proficiency('advanced') ?? 0, context.proficiency('unarmed') ?? 0);
    return best >= RANKS[weaponProf[1]!]! ? 'met' : 'unmet';
  }
  if (/^(?:trained|expert|master|legendary) in light, medium, or heavy armor$/.test(text)) {
    const r = RANKS[/^(trained|expert|master|legendary)/.exec(text)![1]!]!;
    const best = Math.max(context.proficiency('light') ?? 0, context.proficiency('medium') ?? 0, context.proficiency('heavy') ?? 0);
    return best >= r ? 'met' : 'unmet';
  }

  // Наличие фамильяра, спутника, ритуала, особенности колдовства класса.
  if (/^(?:you )?have a spellcasting class feature$/.test(text)) return context.hasSpellcastingClassFeature ? 'met' : 'unmet';
  if (/^(?:you )?have a familiar$|^familiar$/.test(text)) return context.hasFamiliar ? 'met' : 'unmet';
  if (/^(?:you )?have an? (?:animal )?companion$|^animal companion$/.test(text)) return context.hasCompanion ? 'met' : 'unmet';
  if (/^ability to cast a ritual$/.test(text)) return context.hasRitual ? 'met' : 'unmet';

  // Ранг: «expert in Athletics», «trained in Arcana, Nature, Occultism, or Religion», «trained in Society, and Thievery».
  const rank = /^(trained|expert|master|legendary) in (.+)$/.exec(text);
  if (rank) return checkRank(RANKS[rank[1]!]!, rank[2]!, /\band\b/.test(rank[2]!) ? 'all' : 'any', context);
  const legendary = /^(trained|expert|master|legendary) (acrobatics|arcana|athletics|crafting|deception|diplomacy|intimidation|medicine|nature|occultism|performance|religion|society|stealth|survival|thievery)$/.exec(text);
  if (legendary) return context.skillRank(legendary[2]!) >= RANKS[legendary[1]!]! ? 'met' : 'unmet';

  // Атрибут: «Strength +2» (ремастер, модификатор) и «Strength 14» (старые книги, значение).
  const attribute = /^(strength|dexterity|constitution|intelligence|wisdom|charisma) (\+?)(\d+)$/.exec(text);
  if (attribute) {
    const need = attribute[2] ? Number(attribute[3]) : Math.floor((Number(attribute[3]) - 10) / 2);
    return context.attribute(ATTRIBUTES[attribute[1]!]!) >= need ? 'met' : 'unmet';
  }

  // Колдовство.
  if (/^(?:you(?:'re| are) )?(?:ability|able) to cast spells(?: from| using) spell slots$/.test(text) || text === 'spellcasting class feature' || text === 'spell slots') return context.spellcasting.slots ? 'met' : 'unmet';
  if (/^(?:you(?:'re| are) )?(?:ability|able) to cast spells$/.test(text)) return context.spellcasting.any ? 'met' : 'unmet';
  if (text === 'ability to cast focus spells' || text === 'focus pool' || text === 'focus spells') return context.spellcasting.focus ? 'met' : 'unmet';
  const tradition = /^(?:ability to cast |able to cast )?(arcane|divine|occult|primal) spells(?: (?:from|using) spell slots)?$/.exec(text);
  if (tradition) return context.spellcasting.traditions.has(tradition[1]!) ? 'met' : 'unmet';

  // Освящение: «holy», «unholy», «you aren't holy».
  const sanctified = /^(you aren't |you are not |not )?(holy|unholy)$/.exec(text);
  if (sanctified) return context.traits.has(sanctified[2]!) !== Boolean(sanctified[1]) ? 'met' : 'unmet';

  // Чувства.
  if (text === 'low-light vision') return context.senses.has('low-light-vision') || context.senses.has('darkvision') || context.senses.has('greater-darkvision') ? 'met' : 'unmet';
  if (text === 'darkvision') return context.senses.has('darkvision') || context.senses.has('greater-darkvision') ? 'met' : 'unmet';

  // Божество.
  if (text === 'you follow a deity' || text === 'worship a deity' || text === 'deity') return context.deity ? 'met' : 'unmet';
  const worshipper = /^(?:worshipp?er|follower) of (.+)$/.exec(text);
  if (worshipper) return context.deity === sluggifyText(worshipper[1]!) ? 'met' : context.knows(sluggifyText(worshipper[1]!)) ? 'unmet' : 'unknown';

  // Уровень персонажа.
  const level = /^(?:character )?level (\d+)$|^(\d+)(?:st|nd|rd|th) level$/.exec(text);
  if (level) return context.level >= Number(level[1] ?? level[2]) ? 'met' : 'unmet';

  // Признак: «elf trait», «ardande trait, plant trait, or wood trait» приходит сюда уже по частям.
  const trait = /^(.+) trait$/.exec(text);
  // «holy or unholy trait»: несколько признаков на выбор — делится на части выше (достаточно одного).
  if (trait && /\bor\b|,/.test(trait[1]!)) return 'unknown';
  if (trait) return context.traits.has(sluggifyText(trait[1]!)) ? 'met' : 'unmet';

  return checkName(text, context);
}

/** Проверяет одну предпосылку (одну строку из списка предпосылок черты). */
export function checkPrerequisite(english: string, context: PrerequisiteContext): PrerequisiteStatus {
  const text = strip(english);
  if (!text) return 'met';
  // Точка с запятой — отдельные требования, все обязательны.
  if (text.includes(';')) return combine(text.split(';').map((part) => checkPrerequisite(part, context)), 'all');
  // Целиком как одно требование: имена бывают с «or» и запятыми («Scurry!», «Rise, My Creature!»).
  const whole = checkSingle(text, context);
  if (whole !== 'unknown') return whole;
  // «A, B, or C» и «A or B» — достаточно одного; «A and B», «A, B» без «or» — нужны все.
  // Поддержка общего суффикса «Dedication»: «Acrobat, Celebrity, Dandy, or Gladiator Dedication».
  const parts = splitList(text);
  if (parts.length < 2) return whole;
  const endsWithDedication = /\bdedication$/.test(text);
  const normalizedParts = endsWithDedication
    ? parts.map((p) => (/\bdedication$/.test(p) ? p : `${p} dedication`))
    : parts;
  const mode = /\bor\b/.test(text) ? 'any' : 'all';
  return combine(normalizedParts.map((part) => checkSingle(part, context)), mode);
}
