/**
 * Сердца заклинаний (Spellhearts, Блок 3.5 + аудит v0.4.2): прикрепление к доспеху или оружию (макс. 1 на вещь),
 * извлечение заклинаний (чары безлимитно, уровневые — 1/день), фиксированного КС/атаки,
 * пассивных и активируемых сопротивлений энергии на доспехе и временного доп. урона на оружии после сотворения.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

export interface SpellheartSpellRef {
  uuid: string;
  name: string;
  rank: number;
  cantrip: boolean;
  /** Использовано ли сегодня (для уровневых заклинаний 1/день). */
  spent: boolean;
}

export interface SpellheartArmorResistance {
  type: string;
  value: number;
  label: string;
}

export interface SpellheartTriggeredArmorEffect {
  resistances: SpellheartArmorResistance[];
  weakness: { type: string; value: number; label: string } | null;
  duration: { value: number; unit: 'rounds' | 'minutes'; expiry: 'turn-end' | 'turn-start' };
  requiredTrait: string | null;
}

export interface SpellheartWeaponBonus {
  diceNumber: number;
  dieSize: 'd4' | 'd6' | 'd8' | 'd10' | 'd12' | null;
  /** Плоский бонус урона (например, Thirsty Chalice: +1/+2/+4 void). */
  flatBonus?: number;
  /** Продолжительный ли урон (persistent). */
  persistent?: boolean;
  damageType: string;
  /** Необязательный признак заклинания, которое нужно сотворить с сердца (напр. 'fire', 'electricity'). */
  requiredTrait: string | null;
}

export interface ParsedSpellheart {
  dc: number | null;
  attack: number | null;
  spells: Omit<SpellheartSpellRef, 'spent'>[];
  /** Первое пассивное сопротивление (для обратной совместимости). */
  armorResistance: SpellheartArmorResistance | null;
  /** Все пассивные сопротивления доспеха (могут быть двойные, напр. Devilwing Badge: огонь + нечестивый). */
  armorResistances: SpellheartArmorResistance[];
  /** Временное сопротивление после сотворения заклинания с сердца (напр. Thorn Triad, Wyrm Claw, Wyrm Spindle). */
  armorResistanceTriggered: SpellheartTriggeredArmorEffect | null;
  weaponBonus: SpellheartWeaponBonus | null;
}

const SPELL_LINK_RE = /@UUID\[(Compendium\.[\w-]+\.spells-srd\.Item\.[^\]]+)\](?:\{([^}]*)\})?/gi;

const DAMAGE_TYPE_MAP: Record<string, string> = {
  acid: 'acid',
  кислот: 'acid',
  cold: 'cold',
  холод: 'cold',
  electricity: 'electricity',
  электр: 'electricity',
  fire: 'fire',
  огн: 'fire',
  огон: 'fire',
  force: 'force',
  сил: 'force',
  mental: 'mental',
  ментал: 'mental',
  психич: 'mental',
  poison: 'poison',
  яд: 'poison',
  sonic: 'sonic',
  звук: 'sonic',
  vitality: 'vitality',
  жизн: 'vitality',
  positive: 'vitality',
  void: 'void',
  пустот: 'void',
  negative: 'void',
  precision: 'precision',
  точн: 'precision',
  slashing: 'slashing',
  рубящ: 'slashing',
  piercing: 'piercing',
  колющ: 'piercing',
  bludgeoning: 'bludgeoning',
  дробящ: 'bludgeoning',
  spirit: 'spirit',
  дух: 'spirit',
  unholy: 'unholy',
  нечестив: 'unholy',
  holy: 'holy',
  свящ: 'holy',
  bleed: 'bleed',
  кровотеч: 'bleed',
  physical: 'physical',
  физич: 'physical',
  falling: 'bludgeoning',
  паден: 'bludgeoning',
  all: 'all-damage',
  всем: 'all-damage',
};

const DAMAGE_TYPE_LABELS_RU: Record<string, string> = {
  acid: 'кислоте',
  cold: 'холоду',
  electricity: 'электричеству',
  fire: 'огню',
  force: 'силе',
  mental: 'ментальному урону',
  poison: 'яду',
  sonic: 'звуку',
  vitality: 'жизненной энергии',
  void: 'пустоте',
  precision: 'точному урону',
  slashing: 'рубящему урону',
  piercing: 'колющему урону',
  bludgeoning: 'дробящему урону',
  spirit: 'духу',
  unholy: 'нечестивому урону',
  holy: 'священному урону',
  bleed: 'кровотечению',
  physical: 'физическому урону',
  'all-damage': 'всему урону',
};

function normalizeDamageType(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s || ['урон', 'урону', 'урона', 'damage', 'persistent', 'продолжительн', 'продолжительному', 'от', 'к', 'атакам', 'attacks', 'effects', 'эффектам'].some((w) => s === w || (w.length >= 6 && s.startsWith(w)))) {
    return null;
  }
  if (DAMAGE_TYPE_MAP[s]) return DAMAGE_TYPE_MAP[s]!;
  for (const [key, val] of Object.entries(DAMAGE_TYPE_MAP)) {
    if (s.startsWith(key)) return val;
  }
  return null;
}

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isSpellheart(item: Any): boolean {
  if (!item) return false;
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  return traits.includes('spellheart');
}

export function affixedTargetId(item: Any): string | null {
  const val = item?.flags?.lodge?.affixedTo;
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

/** Возвращает другое сердце, уже прикреплённое к данной вещи (максимум 1 сердце на доспех/оружие). */
export function spellheartAffixedToHost(actor: Any, hostId: string, exceptItemId?: string | null): Any | null {
  for (const item of actor?.inventory?.contents ?? []) {
    if (exceptItemId && String(item.id) === String(exceptItemId)) continue;
    if (!isSpellheart(item)) continue;
    if (affixedTargetId(item) === String(hostId)) return item;
  }
  return null;
}

function itemIsMetal(item: Any): boolean | null {
  const mat = String(item?.system?.material?.type ?? '').toLowerCase();
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  if (mat) {
    if (['wood', 'leather', 'cloth', 'hide', 'bone', 'stone', 'glass', 'dragonhide', 'darkwood', 'duskwood'].includes(mat)) return false;
    return true;
  }
  if (traits.includes('wood')) return false;
  return null;
}

/** Доспехи и оружие, к которым можно прикрепить это сердце заклинаний. */
export function compatibleAffixHosts(actor: Any, spellheart: Any): { item: Any; occupiedBy: string | null }[] {
  if (!actor || !isSpellheart(spellheart) || spellheart.isIdentified === false) return [];
  const usageVal = String(spellheart.system?.usage?.value ?? '').toLowerCase();
  const metalOnly = usageVal.includes('metal-armor') && !usageVal.includes('non-metal');
  const nonMetalOnly = usageVal.includes('non-metal');
  const out: { item: Any; occupiedBy: string | null }[] = [];

  for (const host of actor.inventory?.contents ?? []) {
    if (host.id === spellheart.id) continue;
    if (host.type !== 'armor' && host.type !== 'weapon') continue;
    if (host.system?.equipped?.carryType === 'dropped') continue;
    const hostTraits: string[] = Array.isArray(host.system?.traits?.value) ? host.system.traits.value : [];
    if (host.type === 'weapon' && hostTraits.includes('bomb')) continue;
    if (metalOnly || nonMetalOnly) {
      const m = itemIsMetal(host);
      if (metalOnly && m === false) continue;
      if (nonMetalOnly && m === true) continue;
    }
    const occupied = spellheartAffixedToHost(actor, String(host.id), String(spellheart.id));
    out.push({ item: host, occupiedBy: occupied ? String(occupied.name) : null });
  }
  return out;
}

/** Активно ли сердце заклинаний: прикреплено к надетому доспеху или к оружию в руках. */
export function getSpellheartHost(actor: Any, spellheart: Any): Any | null {
  const hostId = affixedTargetId(spellheart);
  if (!hostId || !actor) return null;
  const host = actor.items?.get?.(hostId);
  if (!host || (host.type !== 'armor' && host.type !== 'weapon')) return null;
  return host;
}

export function isSpellheartActive(actor: Any, spellheart: Any): boolean {
  if (!isSpellheart(spellheart) || spellheart.isIdentified === false) return false;
  const host = getSpellheartHost(actor, spellheart);
  if (!host) return false;
  if (host.type === 'armor') {
    return Boolean(host.isEquipped || (host.system?.equipped?.carryType === 'worn' && host.system?.equipped?.inSlot));
  }
  return host.system?.equipped?.carryType === 'held' && (Number(host.system?.equipped?.handsHeld ?? 0) || 0) >= 1;
}

function parseSpellheartSection(html: string, headings: RegExp): string {
  const re = new RegExp(
    `(?:<(?:p|li)>\\s*)+<strong>\\s*(?:${headings.source})\\s*:?\\s*<\\/strong>([\\s\\S]*?)(?=<\\/li>|(?:<(?:p|li)>\\s*)+<strong>\\s*(?:Armor|Weapon|Activate|Доспех|Броня|Оружие|Активац|Активир)|<hr\\s*\\/?>|<\\/ul>|$)`,
    'i',
  );
  const m = re.exec(html);
  return m?.[1] ?? '';
}

function extractDamageTypesList(fragment: string): string[] {
  // Отрезаем хвост после «and a +1 item bonus» / «and weakness» / «until» / «for » / «на » / «до конца»
  const trimmed = fragment
    .split(/(?:,?\s*(?:and|и)\s+(?:a\s+)?\+?\d+\s+(?:item|status|circumstance|бонус)|,?\s*(?:and|и)\s+(?:weakness|слабост)|until\b|for\s+(?:the\s+next\s+|\d)|до\s+конца|на\s+\d|в\s+течение|кроме|except|\.)/i)[0] ?? '';
  const cleaned = trimmed
    .replace(/@UUID\[[^\]]+\](?:\{([^}]*)\})?/gi, '$1')
    .replace(/@Trait\[[^\]]+\](?:\{([^}]*)\})?/gi, '$1')
    .replace(/\b(?:persistent|damage|to|of)\b/gi, ' ')
    .replace(/(?:^|[\s,;/])(?:продолжительн[а-яё]*|урон[а-яё]*|к|от)(?=$|[\s,;/])/gi, ' ');
  const tokens = cleaned
    .split(/[,;/]+|\s+(?:and|or|и|или)\s+|\s+/i)
    .map((t) => t.trim())
    .filter(Boolean);
  const types: string[] = [];
  for (const tok of tokens) {
    const dt = normalizeDamageType(tok);
    if (dt && !types.includes(dt)) types.push(dt);
  }
  return types;
}

function parseRequiredSpellTrait(rawSection: string, section: string): string | null {
  const traitTag = /@Trait\[([a-z-]+)\](?:\{[^}]*\})?\s+(?:заклинан|spell)/i.exec(rawSection);
  if (traitTag) {
    const t = traitTag[1]!.trim().toLowerCase();
    if (!['spell', 'cantrip', 'non', 'non-cantrip'].includes(t)) return t;
  }
  const enTrait = /after\s+you\s+cast\s+(?:a|an)\s+([a-z-]+)\s+spell/i.exec(section);
  if (enTrait) {
    const t = enTrait[1]!.trim().toLowerCase();
    if (!['spell', 'cantrip', 'non', 'non-cantrip'].includes(t)) return t;
  }
  const ruTrait = /после\s+(?:того\s+как\s+вы\s+)?сотвор[а-яё]*\s+(?:([а-яё-]+)\s+)?заклинан[а-яё]*(?:\s+([а-яё-]+))?/i.exec(section);
  if (ruTrait) {
    const candidate = ruTrait[1] ?? ruTrait[2] ?? '';
    const mapped = candidate ? normalizeDamageType(candidate) : null;
    if (mapped) return mapped;
    if (/растен|plant/i.test(candidate)) return 'plant';
    if (/воздуш|воздух|air/i.test(candidate)) return 'air';
    if (/водн|вод|water/i.test(candidate)) return 'water';
    if (/земл|земн|earth/i.test(candidate)) return 'earth';
    if (/дерев|wood/i.test(candidate)) return 'wood';
    if (/эмоц|emotion/i.test(candidate)) return 'emotion';
    if (/призыв|conjuration/i.test(candidate)) return 'conjuration';
  }
  return null;
}

function parseArmorResistances(html: string): {
  passive: SpellheartArmorResistance[];
  triggered: SpellheartTriggeredArmorEffect | null;
} {
  const rawSection = parseSpellheartSection(html, /Armor|Доспех|Броня/i);
  const section = plainText(rawSection);
  if (!section) return { passive: [], triggered: null };

  const isTriggered = /after\s+you\s+cast|после\s+(?:того\s+как\s+вы\s+)?сотвор/i.test(section);
  const found: SpellheartArmorResistance[] = [];

  // EN: "resistance 5 to fire and unholy" / "resistance 10 to acid, cold, electricity, and fire"
  const enMatch = /resistance\s+(\d+)\s+to\s+([^.;]+)/i.exec(section);
  if (enMatch) {
    const value = Math.max(1, Number(enMatch[1]));
    const types = extractDamageTypesList(enMatch[2]!);
    for (const type of types) {
      if (!found.some((r) => r.type === type)) {
        found.push({ type, value, label: DAMAGE_TYPE_LABELS_RU[type] ?? type });
      }
    }
  }

  // RU: "сопротивление 5 урону холодом", "сопротивление 5 к огню и нечестивому урону", "сопротивление 2 ментальному урону"
  if (!found.length) {
    const ru1 = /сопротивлен[а-яё]*\s+(\d+)\s+(?:к\s+)?([^.;]+)/i.exec(section);
    if (ru1) {
      const value = Math.max(1, Number(ru1[1]));
      const types = extractDamageTypesList(ru1[2]!);
      for (const type of types) {
        if (!found.some((r) => r.type === type)) {
          found.push({ type, value, label: DAMAGE_TYPE_LABELS_RU[type] ?? type });
        }
      }
    }
  }

  // RU reversed: "сопротивление урону холодом 5" / "сопротивление ментальному урону 5"
  if (!found.length) {
    const ru2 = /сопротивлен[а-яё]*\s+(?:к\s+)?(?:урону\s+)?([а-яё]+(?:\s+урону)?)\s+(\d+)/i.exec(section);
    if (ru2) {
      const value = Math.max(1, Number(ru2[2]));
      const types = extractDamageTypesList(ru2[1]!);
      for (const type of types) {
        if (!found.some((r) => r.type === type)) {
          found.push({ type, value, label: DAMAGE_TYPE_LABELS_RU[type] ?? type });
        }
      }
    }
  }

  if (!found.length) return { passive: [], triggered: null };

  if (!isTriggered) {
    return { passive: found, triggered: null };
  }

  // Временное сопротивление после сотворения заклинания с сердца.
  let weakness: SpellheartTriggeredArmorEffect['weakness'] = null;
  const wEn = /weakness\s+(\d+)\s+to\s+([a-z]+)/i.exec(section);
  const wRu = /слабост[а-яё]*\s+(\d+)\s+(?:к\s+)?(?:урону\s+)?([а-яё]+)/i.exec(section);
  const wm = wEn ?? wRu;
  if (wm) {
    const wt = normalizeDamageType(wm[2]!);
    if (wt) weakness = { type: wt, value: Math.max(1, Number(wm[1])), label: DAMAGE_TYPE_LABELS_RU[wt] ?? wt };
  }

  const dur =
    /for\s+1\s+minute|на\s+1\s+мин/i.test(section)
      ? { value: 1, unit: 'minutes' as const, expiry: 'turn-start' as const }
      : { value: 1, unit: 'rounds' as const, expiry: 'turn-end' as const };

  return {
    passive: [],
    triggered: {
      resistances: found,
      weakness,
      duration: dur,
      requiredTrait: parseRequiredSpellTrait(rawSection, section),
    },
  };
}

function parseWeaponBonus(html: string): SpellheartWeaponBonus | null {
  const rawSection = parseSpellheartSection(html, /Weapon|Оружие/i);
  const section = plainText(rawSection);
  if (!section) return null;

  let diceNumber = 0;
  let dieSize: SpellheartWeaponBonus['dieSize'] = null;
  let flatBonus = 0;
  let persistent = false;
  let damageType: string | null = null;

  // 1. @Damage[1d6[mental]] или @Damage[1d4[persistent,electricity]] или @Damage[2[void]]
  const tagMatch = /@Damage\[\s*(\d+)(?:\s*d\s*(4|6|8|10|12))?\s*\[([^\]]+)\]\s*\]/i.exec(rawSection);
  if (tagMatch) {
    const count = Math.max(0, Number(tagMatch[1]));
    const die = tagMatch[2] ? (`d${tagMatch[2]}` as SpellheartWeaponBonus['dieSize']) : null;
    const tagParts = tagMatch[3]!
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    persistent = tagParts.includes('persistent');
    const typePart = tagParts.find((p) => p !== 'persistent' && p !== 'splash') ?? '';
    damageType = typePart ? normalizeDamageType(typePart) : null;
    if (die) {
      diceNumber = Math.max(1, count);
      dieSize = die;
    } else if (count > 0) {
      flatBonus = count;
    }
  }

  // 2. EN plain: "deal(s) (an additional|extra) 1d6 (persistent) cold damage"
  if (!damageType) {
    const en = /deal[s]?\s+(?:an?\s+)?(?:(?:additional|extra)\s+)?(\d+)\s*d\s*(4|6|8|10|12)\s+(persistent\s+)?([a-z]+)\s+damage/i.exec(section);
    if (en) {
      diceNumber = Math.max(1, Number(en[1]));
      dieSize = `d${en[2]}` as SpellheartWeaponBonus['dieSize'];
      persistent = Boolean(en[3]);
      damageType = normalizeDamageType(en[4]!);
    }
  }

  // 3. RU plain: "наносят дополнительные 1d6 (продолжительного) урона холодом" / "дополнительный 1d4 урона огнём"
  if (!damageType) {
    const ru = /нанос[а-яё]*\s+(?:дополнительн[а-яё]*\s+)?(\d+)\s*d\s*(4|6|8|10|12)\s+(?:доп[а-яё.]*\s+)?(продолжительн[а-яё]*\s+)?(?:урон[а-яё]*\s+)?([а-яё]+)/i.exec(section);
    if (ru) {
      diceNumber = Math.max(1, Number(ru[1]));
      dieSize = `d${ru[2]}` as SpellheartWeaponBonus['dieSize'];
      persistent = Boolean(ru[3]);
      damageType = normalizeDamageType(ru[4]!);
    }
  }

  if (!damageType || (!dieSize && !flatBonus)) return null;

  return {
    diceNumber,
    dieSize,
    ...(flatBonus ? { flatBonus } : {}),
    ...(persistent ? { persistent: true } : {}),
    damageType,
    requiredTrait: parseRequiredSpellTrait(rawSection, section),
  };
}

export function parseSpellheartData(item: Any): ParsedSpellheart {
  const html = String(item?.system?.description?.value ?? item?._source?.system?.description?.value ?? '');
  const plain = plainText(
    html
      .replace(/@UUID\[[^\]]+\](?:\{([^}]*)\})?/gi, '$1')
      .replace(/@Trait\[[^\]]+\](?:\{([^}]*)\})?/gi, '$1')
      .replace(/\[\[\s*\/r[^\]]*\]\]\{([^}]*)\}/gi, '$1'),
  );
  const dcMatch =
    /(?:spell\s+DC\s+(?:is\s+|of\s+)?|КС\s+(?:[а-яё-]+\s+){0,4}заклинан[а-яё]*[^.\d]{0,90})(\d{1,2})\b/i.exec(plain) ??
    /(?:DC|КС)\s*[:—-]?\s*(\d{1,2})\b/i.exec(plain);
  const atkMatch =
    /\[\[\s*\/r\s*1d20\s*\+\s*(\d{1,2})\s*#?\s*(?:spell\s+attack|бросок\s+атак[а-яё]*\s+заклинан|атак[а-яё]*\s+заклинан)/i.exec(html) ??
    /(?:spell\s+attack\s+(?:roll|modifier)?[^+\d.]{0,90}|атак[а-яё]*(?:\s+[^\d.,;]{1,30}){0,6}\s+заклинан[а-яё]*[^+\d.]{0,90})\+?\s*(\d{1,2})\b/i.exec(plain) ??
    /\+\s*(\d{1,2})\s*(?:к\s+)?(?:броск[а-яё]*\s+)?атак[а-яё]*\s+заклинан/i.exec(plain);
  const dcVal = dcMatch ? Number(dcMatch[1]) : null;
  const dc = dcVal !== null && dcVal >= 10 && dcVal <= 60 ? Math.trunc(dcVal) : null;
  const atkVal = atkMatch ? Number(atkMatch[1]) : null;
  const attack = atkVal !== null && atkVal >= 0 && atkVal <= 50 ? Math.trunc(atkVal) : null;

  const seen = new Set<string>();
  const spells: Omit<SpellheartSpellRef, 'spent'>[] = [];
  for (const m of html.matchAll(SPELL_LINK_RE)) {
    const rawUuid = m[1]!;
    const doc = G.fromUuidSync?.(rawUuid);
    if (!doc || doc.type !== 'spell') continue;
    const uuid = String(doc.uuid ?? rawUuid);
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const traits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
    const cantrip = traits.includes('cantrip') || Boolean(doc.isCantrip);
    const around = plainText(html.slice(Math.max(0, (m.index ?? 0) - 60), Math.min(html.length, (m.index ?? 0) + m[0]!.length + 80)));
    const rankMatch = /(\d+)[-\sа-яёstndrdth]*(?:ранг|уровн|rank|level)/i.exec(around);
    const baseRank = Math.max(1, Number(doc.baseRank ?? doc.system?.level?.value ?? 1) || 1);
    const rank = cantrip ? 0 : (rankMatch ? Math.max(baseRank, Math.min(10, Number(rankMatch[1]))) : baseRank);
    spells.push({
      uuid,
      name: String(doc.name ?? m[2] ?? uuid.split('.').pop()),
      rank,
      cantrip,
    });
  }

  const armor = parseArmorResistances(html);
  return {
    dc,
    attack,
    spells,
    armorResistance: armor.passive[0] ?? null,
    armorResistances: armor.passive,
    armorResistanceTriggered: armor.triggered,
    weaponBonus: parseWeaponBonus(html),
  };
}

// Старые записи могут хранить полный UUID как путь полей. При чтении принимаем оба вида.
export function spellheartSpent(item:Any,uuid:string):boolean{
  const saved=item?.flags?.lodge?.spellheartUses??{};
  return Boolean(saved[uuid.replaceAll('.','_')]??saved[uuid]??uuid.split('.').reduce((obj:Any,k)=>obj?.[k],saved));
}

export function spellheartSpellsForView(item: Any): SpellheartSpellRef[] {
  const parsed = parseSpellheartData(item);
  return parsed.spells.map((s) => ({
    ...s,
    spent: s.cantrip ? false : spellheartSpent(item,s.uuid),
  }));
}

export async function markSpellheartSpellSpent(item: Any, spellUuid: string, spent: boolean): Promise<void> {
  const key=spellUuid.replaceAll('.','_');
  if(!spent && !parseSpellheartData(item).spells.some(s=>s.uuid!==spellUuid && spellheartSpent(item,s.uuid))){
    await item.update({ 'flags.lodge.-=spellheartUses': null });
  }else await item.update({['flags.lodge.spellheartUses.'+key]:spent});
}

/** Синхронизирует пассивные эффекты сопротивления для сердец заклинаний на надетой броне. */
export async function reconcileSpellheartArmorEffects(actor: Any): Promise<void> {
  if (!actor || !actor.inventory) return;
  const desired = new Map<string, { item: Any; resistances: SpellheartArmorResistance[]; host: Any; expectedName: string }>();
  for (const item of actor.inventory.contents ?? []) {
    if (!isSpellheart(item) || !isSpellheartActive(actor, item)) continue;
    const host = getSpellheartHost(actor, item);
    if (!host || host.type !== 'armor') continue;
    const parsed = parseSpellheartData(item);
    if (!parsed.armorResistances.length) continue;
    const summary = parsed.armorResistances.map((r) => `${r.label} ${r.value}`).join(', ');
    const expectedName = `${item.name} (${host.name}): сопротивление ${summary}`;
    desired.set(`lodge-spellheart-armor-${item.id}`, { item, resistances: parsed.armorResistances, host, expectedName });
  }

  const existing = (actor.itemTypes?.effect ?? []).filter((e: Any) =>
    String(e.slug ?? '').startsWith('lodge-spellheart-armor-'),
  );
  const toDelete: string[] = [];
  const presentSlugs = new Set<string>();
  for (const eff of existing) {
    const slug = String(eff.slug ?? '');
    const want = desired.get(slug);
    if (!want) {
      toDelete.push(String(eff.id));
    } else if (
      String(eff.flags?.lodge?.spellheartHostId ?? '') !== String(want.host.id) ||
      String(eff.name ?? '') !== want.expectedName
    ) {
      // Перекрепили сердце к другому доспеху или поменялся набор сопротивлений — пересоздаём эффект.
      toDelete.push(String(eff.id));
    } else {
      presentSlugs.add(slug);
    }
  }
  if (toDelete.length) {
    await actor.deleteEmbeddedDocuments('Item', toDelete);
  }

  const toCreate: Json[] = [];
  for (const [slug, { item, resistances, host, expectedName }] of desired) {
    if (presentSlugs.has(slug)) continue;
    toCreate.push({
      type: 'effect',
      name: expectedName,
      img: (typeof item.img === 'string' && item.img) || 'systems/pf2e/icons/default-icons/effect.svg',
      system: {
        slug,
        description: { value: `<p>Пассивный бонус сердца заклинаний «${item.name}», прикреплённого к доспеху «${host.name}».</p>` },
        rules: resistances.map((res) => ({ key: 'Resistance', type: res.type, value: res.value })),
        level: { value: Number(item.level ?? 1) || 1 },
        duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
        tokenIcon: { show: false },
        context: { origin: { actor: actor.uuid, token: null, item: item.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null },
      },
      flags: { lodge: { spellheartItemId: String(item.id), spellheartHostId: String(host.id), autoArmorEffect: true } },
    });
  }
  if (toCreate.length) {
    await actor.createEmbeddedDocuments('Item', toCreate);
  }
}

function spellMatchesRequiredTrait(spellDoc: Any, requiredTrait: string | null): boolean {
  if (!requiredTrait) return true;
  const spellTraits: string[] = Array.isArray(spellDoc?.system?.traits?.value)
    ? spellDoc.system.traits.value.map((t: Any) => String(t).toLowerCase())
    : [];
  const req = requiredTrait.toLowerCase();
  return spellTraits.includes(req) || (req === 'plant' && spellTraits.includes('wood'));
}

/** При сотворении заклинания с сердца на оружии в руках — вешает временный бонус урона до конца след. хода. */
export async function applySpellheartWeaponBonus(
  actor: Any,
  spellheart: Any,
  spellDoc: Any,
): Promise<string | null> {
  if (!actor || !spellheart || !isSpellheartActive(actor, spellheart)) return null;
  const host = getSpellheartHost(actor, spellheart);
  if (!host || host.type !== 'weapon') return null;
  const parsed = parseSpellheartData(spellheart);
  const bonus = parsed.weaponBonus;
  if (!bonus) return null;
  if (!spellMatchesRequiredTrait(spellDoc, bonus.requiredTrait)) return null;

  const slug = `lodge-spellheart-weapon-${spellheart.id}`;
  const prev = (actor.itemTypes?.effect ?? []).filter((e: Any) => e.slug === slug).map((e: Any) => String(e.id));
  if (prev.length) await actor.deleteEmbeddedDocuments('Item', prev);

  const rule: Json = bonus.dieSize
    ? {
        key: 'DamageDice',
        selector: 'strike-damage',
        diceNumber: bonus.diceNumber,
        dieSize: bonus.dieSize,
        damageType: bonus.damageType,
        ...(bonus.persistent ? { category: 'persistent' } : {}),
        predicate: [`item:id:${host.id}`],
      }
    : {
        key: 'FlatModifier',
        selector: 'strike-damage',
        value: bonus.flatBonus ?? 1,
        damageType: bonus.damageType,
        ...(bonus.persistent ? { damageCategory: 'persistent' } : {}),
        predicate: [`item:id:${host.id}`],
      };

  const amountLabel = bonus.dieSize ? `${bonus.diceNumber}${bonus.dieSize}` : `${bonus.flatBonus ?? 1}`;
  const persistLabel = bonus.persistent ? ' продолж.' : '';
  const label = `${spellheart.name}: +${amountLabel}${persistLabel} (${host.name})`;
  await actor.createEmbeddedDocuments('Item', [
    {
      type: 'effect',
      name: label,
      img: (typeof spellheart.img === 'string' && spellheart.img) || 'systems/pf2e/icons/default-icons/effect.svg',
      system: {
        slug,
        description: { value: `<p>После сотворения заклинания с сердца «${spellheart.name}» удары оружием «${host.name}» наносят дополнительный урон до конца вашего следующего хода.</p>` },
        rules: [rule],
        level: { value: Number(spellheart.level ?? 1) || 1 },
        duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: false },
        tokenIcon: { show: true },
        context: { origin: { actor: actor.uuid, token: null, item: spellheart.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null },
      },
      flags: { lodge: { spellheartItemId: String(spellheart.id), autoWeaponEffect: true } },
    },
  ]);
  return label;
}

/** Применяет временные эффекты сердца при сотворении заклинания (и бонус урона оружию, и временное сопротивление на доспехе). */
export async function applySpellheartCastEffects(
  actor: Any,
  spellheart: Any,
  spellDoc: Any,
): Promise<string | null> {
  if (!actor || !spellheart || !isSpellheartActive(actor, spellheart)) return null;
  const host = getSpellheartHost(actor, spellheart);
  if (!host) return null;
  if (host.type === 'weapon') {
    return applySpellheartWeaponBonus(actor, spellheart, spellDoc);
  }
  const parsed = parseSpellheartData(spellheart);
  const trig = parsed.armorResistanceTriggered;
  if (!trig || !trig.resistances.length) return null;
  if (!spellMatchesRequiredTrait(spellDoc, trig.requiredTrait)) return null;

  const slug = `lodge-spellheart-armor-trig-${spellheart.id}`;
  const prev = (actor.itemTypes?.effect ?? []).filter((e: Any) => e.slug === slug).map((e: Any) => String(e.id));
  if (prev.length) await actor.deleteEmbeddedDocuments('Item', prev);

  const rules: Json[] = trig.resistances.map((r) => ({ key: 'Resistance', type: r.type, value: r.value }));
  if (trig.weakness) {
    rules.push({ key: 'Weakness', type: trig.weakness.type, value: trig.weakness.value });
  }
  const summary = trig.resistances.map((r) => `${r.label} ${r.value}`).join(', ');
  const label = `${spellheart.name}: сопротивление ${summary} (${host.name})`;
  await actor.createEmbeddedDocuments('Item', [
    {
      type: 'effect',
      name: label,
      img: (typeof spellheart.img === 'string' && spellheart.img) || 'systems/pf2e/icons/default-icons/effect.svg',
      system: {
        slug,
        description: { value: `<p>Временное сопротивление после сотворения заклинания с сердца «${spellheart.name}» на доспехе «${host.name}».</p>` },
        rules,
        level: { value: Number(spellheart.level ?? 1) || 1 },
        duration: { value: trig.duration.value, unit: trig.duration.unit, expiry: trig.duration.expiry, sustained: false },
        tokenIcon: { show: true },
        context: { origin: { actor: actor.uuid, token: null, item: spellheart.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null },
      },
      flags: { lodge: { spellheartItemId: String(spellheart.id), autoArmorTriggeredEffect: true } },
    },
  ]);
  return label;
}
