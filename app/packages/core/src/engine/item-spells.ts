/**
 * Виртуальные заклинания с предметов (Блок 3.1 и 3.5):
 * единое разрешение КС/атаки, создание эфемерного документа SpellPF2e в памяти
 * и сборка полных боевых метаданных (атака, спасбросок, урон, шаблон, противодействие,
 * поддержание, призыв, варианты) для встроенных заклинаний предметов, свитков, палочек,
 * посохов и сердец заклинаний.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { detectSpellCounteract } from './counteract.ts';
import { detectExpandingAuraSpell, type AreaKind, type AreaSide } from './spell-areas.ts';
import { rankedSpellFields, resolveSpellMechanics } from './spell-catalog.ts';
import type { SpellAuditStatus, SpellCastChannel, SpellTabletopHint } from './spell-mechanics.ts';
import { spellSummonInfo, type SpellSummonView } from './summons.ts';
import { parseSpellheartData } from './spellhearts.ts';
import {
  AREA_LABELS,
  areaEffectOf,
  areaShapeOf,
  hasEffectLink,
  rangeFeet,
  spellDamageKindOf,
  spellFixedMaxTargets,
  spellVariantsOf,
  type SpellVariantView,
} from './view.ts';

type Any = any;
const G = globalThis as Any;

export type ItemSpellSourceKind = 'activation' | 'scroll' | 'wand' | 'staff' | 'spellheart';

export interface ItemCastContext {
  itemId: string;
  spellUuid: string;
  rank: number;
  kind: ItemSpellSourceKind;
  activationId?: string | null;
  staffPayMode?: 'charges' | 'slot-plus-charge';
  spontaneousEntryId?: string | null;
  dcOverride?: number | null;
  attackOverride?: number | null;
  /** Перегрузка потраченной палочки (чистая проверка КС 10 перед сотворением). */
  overcharge?: boolean;
  /** Ресурс предмета уже списан (например, палочка уже сломана/уничтожена перегрузкой). */
  alreadySpent?: boolean;
}

export interface ResolvedItemSpellStats {
  entry: Any | null;
  dc: number;
  attack: number;
  tradition: string | null;
  fromItem: boolean;
  /** true, если хоть одно число (КС или атака) отличается от записи колдовства героя и нужно принудительно подставить фиксированную статистику. */
  useFixedStats?: boolean;
}

export interface ItemSpellFullView {
  uuid: string | null;
  slug?: string | null;
  name: string;
  rank: number;
  baseRank?: number;
  /** У посоха: сколько зарядов стоит (ранг; чары — 0). */
  cost: number;
  glyph?: string | null;
  cantrip?: boolean;
  /** Использовано ли сегодня (для дневных заклинаний сердец заклинаний). */
  spent?: boolean;
  attack?: boolean;
  targetsAc?: boolean;
  damage?: boolean;
  /** Характер формулы: только лечение, только урон или оба варианта (как у обычных заклинаний). */
  damageKind?: 'damage' | 'healing' | 'both' | null;
  save?: { statistic: string; basic: boolean; dc: number | null } | null;
  area?: string | null;
  areaShape?: { type: 'burst' | 'cone' | 'line' | 'emanation'; size: number } | null;
  range?: number | null;
  canApplyEffect?: boolean;
  areaEffect?: { kind: AreaKind; side: AreaSide } | null;
  sustained?: boolean;
  expandableAura?: boolean;
  counteract?: boolean;
  maxTargets?: number | null;
  variants?: SpellVariantView[];
  summon?: SpellSummonView | null;
  dc?: number | null;
  attackMod?: number | null;
  /** Есть ли у заклинания хоть какое-то боевое/поддерживаемое/призывное действие. */
  hasCombatAction?: boolean;
  /** Главный канал единой кнопки «Сотворить» (v0.5.4). */
  castChannel?: SpellCastChannel;
  /** Есть ли прямой накладываемый эффект/выбор/TempHP/щит. */
  hasDirectEffect?: boolean;
  /** Есть ли выбор стихии/режима/облика. */
  hasChoices?: boolean;
  /** Двухфазное Воплощение. */
  isIncarnate?: boolean;
  /** Подсказка Ведущему под живой стол. */
  tabletopHint?: SpellTabletopHint | null;
  /** Статус аудита единого каркаса. */
  auditStatus?: SpellAuditStatus;
}

const STANDARD_LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const RARITY_DC: Record<string, number> = { common: 0, uncommon: 2, rare: 5, unique: 10 };

function stdLevelDc(level: number, rarity = 'common'): number {
  const idx = Math.max(0, Math.min(STANDARD_LEVEL_DC.length - 1, Math.trunc(Number(level) || 0)));
  return STANDARD_LEVEL_DC[idx]! + (RARITY_DC[rarity] ?? 0);
}

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Находит лучшую запись колдовства актёра для заклинания (сначала совпадающая традиция, затем наивысший КС). */
export function resolveActorSpellcastingStats(
  actor: Any,
  spellDoc: Any | null,
): { entry: Any; dc: number; attack: number; tradition: string | null } | null {
  const entries: Any[] = (actor?.spellcasting?.contents ?? []).filter(
    (e: Any) => e && e.category !== 'items' && e.system?.prepared?.value !== 'items',
  );
  if (!entries.length) return null;
  const spellTraditions: string[] = Array.isArray(spellDoc?.system?.traits?.traditions)
    ? spellDoc.system.traits.traditions.map((t: Any) => String(t).toLowerCase())
    : [];

  let best: { entry: Any; dc: number; attack: number; tradition: string | null; score: number } | null = null;
  for (const entry of entries) {
    const dc = Number(entry.statistic?.dc?.value ?? 0) || 0;
    const attack = Number(entry.statistic?.check?.mod ?? (dc > 0 ? dc - 10 : 0)) || 0;
    if (dc <= 0) continue;
    const trad = String(entry.tradition ?? entry.system?.tradition?.value ?? '').toLowerCase() || null;
    const matchTrad = Boolean(trad && spellTraditions.includes(trad));
    const score = (matchTrad ? 1000 : 0) + dc;
    if (!best || score > best.score) {
      best = { entry, dc, attack, tradition: trad, score };
    }
  }
  if (!best) return null;
  return { entry: best.entry, dc: best.dc, attack: best.attack, tradition: best.tradition };
}

/** Вычисляет fallback КС/атаки для не-колдующих героев (напр. при Обмане магического предмета). */
function untrainedCasterFallback(actor: Any): { dc: number; attack: number } {
  const level = Math.max(1, Number(actor?.level ?? 1) || 1);
  const abilities = actor?.abilities ?? actor?.system?.abilities ?? {};
  const bestMod = Math.max(
    Number(abilities.cha?.mod ?? 0) || 0,
    Number(abilities.int?.mod ?? 0) || 0,
    Number(abilities.wis?.mod ?? 0) || 0,
    0,
  );
  const dc = 10 + level + 2 + bestMod;
  return { dc, attack: dc - 10 };
}

/** Извлекает явные КС, атаку и флаг «или ваш, если выше» из текста блока/предмета. */
function parseExplicitSpellStats(html: string): { dc: number | null; attack: number | null; higherOfActor: boolean } {
  const plain = plainText(html);
  const higherOfActor =
    /(?:or\s+your\s+(?:class\s+dc\s+or\s+)?spell\s+dc|whichever\s+is\s+higher|используя\s+ваш\s+КС|или\s+ваш\s+(?:собственный\s+)?КС|или\s+твой\s+КС|какой\s+выше|больш(?:ее|ий)\s+из|наибольш[а-яё]*|более\s+высок[а-яё]*)/i.test(
      plain,
    );

  const checkDcMatch = /@Check\[(?:type:)?(?:fortitude|reflex|will)\|[^\]]*\bdc:(\d+)/i.exec(html);
  const spellDcMatch =
    /(?:spell\s+dc\s+(?:is\s+|of\s+)?|КС\s+заклинан[а-яё]*\s*(?:равен\s*|составляет\s*|—\s*|:\s*)?)(\d{1,2})/i.exec(plain);
  // Не берём случайный КС (чистая проверка, Атлетика, зависимость) — только если рядом нет признаков не-заклинательного КС.
  let genericDc: number | null = null;
  if (!checkDcMatch && !spellDcMatch) {
    for (const gm of plain.matchAll(/\b(?:dc|кс)\s*[:.]?\s*(\d{1,2})\b/gi)) {
      const idx = gm.index ?? 0;
      const around = plain.slice(Math.max(0, idx - 35), Math.min(plain.length, idx + gm[0]!.length + 35));
      if (/(?:flat\s+check|чист[а-яё]*\s+проверк|athletics|атлетик|acrobatics|акробат|escape|вырват|освобод|crafting|ремесл|medicine|медицин|thievery|воровств|addiction|зависимост|repair|почин)/i.test(around)) {
        continue;
      }
      genericDc = Number(gm[1]);
      break;
    }
  }
  const dcVal = checkDcMatch ? Number(checkDcMatch[1]) : spellDcMatch ? Number(spellDcMatch[1]) : genericDc;
  const dc = dcVal !== null && Number.isFinite(dcVal) && dcVal >= 10 && dcVal <= 60 ? Math.trunc(dcVal) : null;

  const inlineAtk =
    /\[\[\s*\/r\s*1d20\s*\+\s*(\d{1,2})\s*#?\s*(?:spell\s+attack|(?:бросок\s+)?атак[а-яё]*\s+заклинан)/i.exec(html);
  const textAtk =
    /(?:spell\s+attack\s+(?:roll|modifier)?[^+\d]{0,30}|attack\s+modifier\s+(?:is|of)\s*|атак[а-яё]*\s+заклинан[а-яё]*[^+\d]{0,60})\+?\s*(\d{1,2})/i.exec(
      plain,
    ) ?? /\+\s*(\d{1,2})\s*(?:к\s+)?(?:броск[а-яё]*\s+)?атак[а-яё]*\s+заклинан/i.exec(plain);
  const atkVal = inlineAtk ? Number(inlineAtk[1]) : textAtk ? Number(textAtk[1]) : null;
  const attack = atkVal !== null && Number.isFinite(atkVal) && atkVal >= 0 && atkVal <= 50 ? Math.trunc(atkVal) : null;

  return { dc, attack, higherOfActor };
}

/**
 * Умный подбор КС и атаки заклинания с предмета по согласованным правилам Блока 3:
 *  - свиток / палочка / посох: от записи колдовства героя (fallback для не-магов);
 *  - сердце заклинаний: максимум между КС/атакой сердца и героя;
 *  - встроенная активация: явный КС предмета (при «или ваш, если выше» — максимум), иначе КС героя, у не-магов — КС по уровню предмета.
 */
export function resolveItemSpellStats(
  actor: Any,
  item: Any | null,
  blockHtml: string,
  spellDoc: Any | null,
  sourceKind: ItemSpellSourceKind,
): ResolvedItemSpellStats {
  const actorStats = resolveActorSpellcastingStats(actor, spellDoc);

  if (sourceKind === 'scroll' || sourceKind === 'wand' || sourceKind === 'staff') {
    if (actorStats) return { ...actorStats, fromItem: false };
    const fb = untrainedCasterFallback(actor);
    return { entry: null, dc: fb.dc, attack: fb.attack, tradition: null, fromItem: false };
  }

  if (sourceKind === 'spellheart') {
    const sh = item ? parseSpellheartData(item) : { dc: null, attack: null };
    const itemDc = sh.dc ?? stdLevelDc(Number(item?.level ?? 1) || 1, String(item?.rarity ?? 'common'));
    const itemAttack = sh.attack ?? itemDc - 10;
    if (actorStats) {
      const dc = Math.max(itemDc, actorStats.dc);
      const attack = Math.max(itemAttack, actorStats.attack);
      const useFixedStats = dc !== actorStats.dc || attack !== actorStats.attack;
      return {
        entry: !useFixedStats ? actorStats.entry : null,
        dc,
        attack,
        tradition: actorStats.tradition,
        fromItem: itemDc > actorStats.dc || itemAttack > actorStats.attack,
        useFixedStats,
      };
    }
    return { entry: null, dc: itemDc, attack: itemAttack, tradition: null, fromItem: true, useFixedStats: true };
  }

  // sourceKind === 'activation'
  const itemHtml = String(item?.system?.description?.value ?? item?._source?.system?.description?.value ?? '');
  const blockParsed = parseExplicitSpellStats(blockHtml);
  const fullParsed = blockParsed.dc !== null && blockParsed.attack !== null ? blockParsed : parseExplicitSpellStats(itemHtml);
  const explicitDc = blockParsed.dc ?? fullParsed.dc;
  const explicitAttack = blockParsed.attack ?? fullParsed.attack;
  const higherOfActor = blockParsed.higherOfActor || fullParsed.higherOfActor;

  if (explicitDc !== null) {
    const baseAtk = explicitAttack ?? explicitDc - 10;
    if (higherOfActor && actorStats) {
      const dc = Math.max(explicitDc, actorStats.dc);
      const attack = Math.max(baseAtk, actorStats.attack);
      const useFixedStats = dc !== actorStats.dc || attack !== actorStats.attack;
      return {
        entry: !useFixedStats ? actorStats.entry : null,
        dc,
        attack,
        tradition: actorStats.tradition,
        fromItem: dc > actorStats.dc || attack > actorStats.attack,
        useFixedStats,
      };
    }
    return { entry: null, dc: explicitDc, attack: baseAtk, tradition: actorStats?.tradition ?? null, fromItem: true, useFixedStats: true };
  }

  if (actorStats) return { ...actorStats, fromItem: false };

  const itemLevel = Number(item?.level ?? item?.system?.level?.value ?? 1) || 1;
  const rarity = String(item?.rarity ?? item?.system?.traits?.rarity ?? 'common');
  const dc = stdLevelDc(itemLevel, rarity);
  return { entry: null, dc, attack: explicitAttack ?? dc - 10, tradition: null, fromItem: true };
}

/** Создаёт временную статистику с фиксированными КС/атакой для бросков с предметов. */
export function buildFixedSpellStatistic(actor: Any, label: string, dc: number, attack: number): Any {
  const Modifier = G.game?.pf2e?.Modifier;
  const Statistic = G.game?.pf2e?.Statistic;
  if (!Statistic || !Modifier) {
    return {
      dc: { value: dc },
      check: {
        mod: attack,
        roll: async () => null,
      },
    };
  }
  return new Statistic(actor, {
    slug: 'lodge-item-spell',
    label: label || 'Заклинание с предмета',
    check: {
      type: 'spell-attack-roll',
      modifiers: [new Modifier({ label: label || 'Предмет', modifier: attack, type: 'untyped' })],
    },
    dc: {
      modifiers: [new Modifier({ label: label || 'Предмет', modifier: dc - 10, type: 'untyped' })],
    },
  });
}

/**
 * Создаёт эфемерный экземпляр SpellPF2e в памяти актёра (не записывает в БД актёра),
 * чтобы вся существующая логика спасбросков, автоэффектов, противодействия, поддержания и урона
 * работала для заклинаний со свитков, палочек, посохов, сердец и активаций предметов.
 */
export function createEphemeralItemSpell(
  actor: Any,
  spellUuid: string,
  castRank: number | null,
  stats: ResolvedItemSpellStats,
  label?: string,
): Any | null {
  if (!actor || !spellUuid) return null;
  const doc = G.fromUuidSync?.(spellUuid);
  if (!doc || doc.type !== 'spell') return null;
  const source = structuredClone(doc.toObject());
  delete source._id;
  source._id = `itemspell_${String(doc._id ?? doc.id ?? 'x')}`;
  source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid ?? spellUuid };
  const traits: string[] = Array.isArray(source.system?.traits?.value) ? source.system.traits.value : [];
  const isCantrip = traits.includes('cantrip');
  const baseRank = Math.max(1, Number(source.system?.level?.value ?? 1) || 1);
  const autoCantripRank = Math.max(1, Math.ceil((Number(actor.level ?? 1) || 1) / 2));
  const finalRank = isCantrip
    ? Math.max(baseRank, castRank && castRank > 0 ? Math.trunc(castRank) : autoCantripRank)
    : Math.max(baseRank, Math.min(10, Math.trunc(castRank ?? baseRank) || baseRank));

  source.system = {
    ...(source.system ?? {}),
    location: {
      ...(source.system?.location ?? {}),
      value: stats.entry?.id ?? null,
      heightenedLevel: finalRank,
    },
  };

  const SpellClass =
    (typeof doc.constructor === 'function' && doc.constructor.name !== 'Object' ? doc.constructor : null) ??
    G.CONFIG?.Item?.documentClass;
  if (!SpellClass) return doc;

  const stat = buildFixedSpellStatistic(actor, label ?? String(doc.name ?? 'Предмет'), stats.dc, stats.attack);
  let ephemeral: Any;
  try {
    ephemeral = new SpellClass(source, { parent: actor });
  } catch {
    ephemeral = doc;
  }

  // Перегружаем spellcasting / statistic, чтобы attack, damage и dc брали точные числа предмета/героя.
  const entryProxy = stats.entry
    ? Object.create(stats.entry)
    : {
        id: 'lodge-item-entry',
        name: label ?? 'Предмет',
        category: 'items',
        tradition: stats.tradition ?? 'arcane',
        statistic: stat,
        isFocusPool: false,
        isRitual: false,
        isPrepared: false,
        isSpontaneous: false,
        isInnate: false,
        cast: async () => undefined,
      };
  if (stats.useFixedStats || stats.fromItem || !stats.entry) {
    Object.defineProperty(entryProxy, 'statistic', { value: stat, configurable: true, enumerable: true });
  }
  const attachEntry = (sp: Any): Any => {
    if (!sp) return sp;
    try {
      Object.defineProperty(sp, 'spellcasting', { value: entryProxy, configurable: true });
    } catch {
      // ignore readonly
    }
    if (typeof sp.loadVariant === 'function') {
      const origLoadVariant = sp.loadVariant.bind(sp);
      try {
        Object.defineProperty(sp, 'loadVariant', {
          value: (overrides?: Any) => attachEntry(origLoadVariant(overrides)),
          configurable: true,
        });
      } catch {
        // ignore readonly
      }
    }
    return sp;
  };
  return attachEntry(ephemeral);
}

/**
 * Вычисляет простую формулу урона/лечения заклинания (с учётом усиления interval/fixed)
 * для случаев, когда нативная SpellPF2e#rollDamage возвращает null на эфемерном заклинании предмета
 * (например, у не-заклинателя без записи колдовства в листе).
 */
export function itemSpellFallbackDamageSpec(
  spell: Any,
  castRank: number | null,
): { formula: string; criticalFormula?: string | null; types: string[]; label: string; persistentParts?: { formula: string; types: string[] }[] } | null {
  if (!spell) return null;
  const dmgEntries = Object.entries((spell.system?.damage ?? {}) as Record<string, Any>);
  if (!dmgEntries.length) return null;
  const baseRank = Math.max(1, Number(spell.baseRank ?? spell.system?.level?.value ?? 1) || 1);
  const rank = Math.max(baseRank, Math.min(10, Math.trunc(castRank ?? baseRank) || baseRank));
  const heightening = spell.system?.heightening;

  const parseDiceTerm = (raw: string): { count: number; faces: number; bonus: number } | null => {
    const clean = String(raw ?? '').replace(/\s+/g, '');
    const m = /^(\d+)d(\d+)([+-]\d+)?$/i.exec(clean);
    if (!m) return null;
    return { count: Math.max(0, Number(m[1])), faces: Math.max(1, Number(m[2])), bonus: m[3] ? Number(m[3]) : 0 };
  };

  const parts: string[] = [];
  const types: string[] = [];
  const persistentParts: { formula: string; types: string[] }[] = [];
  for (const [id, entry] of dmgEntries) {
    let formula = String(entry?.formula ?? '').trim();
    if (!formula) continue;
    const dtype = String(entry?.type ?? '').trim();
    const isPersistent = String(entry?.category ?? '').toLowerCase() === 'persistent';

    const fixedLevel = heightening?.type === 'fixed' ? rankedSpellFields(spell.system, rank) : null;
    const fixedDmg = fixedLevel?.damage?.[id]?.formula;
    if (fixedDmg) {
      formula = String(fixedDmg).trim();
    } else if (heightening?.type === 'interval' && heightening.interval && heightening.damage?.[id]) {
      const steps = Math.floor((rank - baseRank) / Number(heightening.interval));
      if (steps > 0) {
        const base = parseDiceTerm(formula);
        const step = parseDiceTerm(String(heightening.damage[id]));
        if (base && step && base.faces === step.faces) {
          const totalCount = base.count + step.count * steps;
          const totalBonus = base.bonus + step.bonus * steps;
          formula = `${totalCount}d${base.faces}${totalBonus > 0 ? `+${totalBonus}` : totalBonus < 0 ? `${totalBonus}` : ''}`;
        } else {
          for (let i = 0; i < steps; i++) formula += ` + ${String(heightening.damage[id]).trim()}`;
        }
      }
    }
    if (isPersistent) {
      persistentParts.push({ formula, types: dtype ? [dtype, 'persistent'] : ['persistent'] });
    } else {
      if (dtype && !types.includes(dtype)) types.push(dtype);
      parts.push(formula);
    }
  }
  if (!parts.length && !persistentParts.length) return null;
  const direct = parts.join(' + ');
  const critDirect = direct ? `2 * (${direct})` : null;
  return {
    formula: direct || persistentParts.map((p) => p.formula).join(' + '),
    ...(critDirect ? { criticalFormula: critDirect } : {}),
    types: types.length ? types : (persistentParts[0]?.types ?? []),
    label: String(spell.name ?? 'Заклинание'),
    ...(persistentParts.length ? { persistentParts } : {}),
  };
}

/** Определяет, можно ли повесить эффект заклинания на цель/себя (как в spellcasting.ts). */
export function spellDocCanApplyEffect(spellDoc: Any): boolean {
  if (!spellDoc) return false;
  const durVal = String(spellDoc.system?.duration?.value ?? '').trim();
  if (durVal.length > 0 || spellDoc.system?.duration?.sustained === true) return true;
  const html = String(spellDoc.system?.description?.value ?? '');
  const uuidRe = /@UUID\[([^\]]+)\]/g;
  for (const match of html.matchAll(uuidRe)) {
    const target = G.fromUuidSync?.(match[1]!);
    if (target && target.type === 'effect') return true;
  }
  return false;
}

/** Строит полный боевой вид заклинания с предмета для вкладок «Колдовство» и «Активации». */
export async function buildItemSpellView(
  actor: Any,
  item: Any | null,
  spellUuid: string,
  rank: number | null,
  cost: number,
  sourceKind: ItemSpellSourceKind,
  opts: { blockHtml?: string; nameOverride?: string; spent?: boolean } = {},
): Promise<ItemSpellFullView | null> {
  const doc = G.fromUuidSync?.(spellUuid);
  if (!doc || doc.type !== 'spell') return null;

  const stats = resolveItemSpellStats(actor, item, opts.blockHtml ?? '', doc, sourceKind);
  const traits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
  const isCantrip = traits.includes('cantrip') || Boolean(doc.isCantrip);
  const baseRank = Math.max(1, Number(doc.baseRank ?? doc.system?.level?.value ?? 1) || 1);
  const castRank = isCantrip
    ? Math.max(1, Math.ceil((Number(actor?.level ?? 1) || 1) / 2))
    : Math.max(baseRank, Math.min(10, Math.trunc(rank ?? baseRank) || baseRank));

  const ephemeral = createEphemeralItemSpell(actor, doc.uuid ?? spellUuid, castRank, stats, String(item?.name ?? doc.name));
  const spellForMeta = ephemeral ?? doc;

  const time = String(spellForMeta.system?.time?.value ?? '');
  const isRangeTime = /^[123]\s*(?:or|to)\s*[123]$/i.test(time.trim());
  const glyph = /^[123]$/.test(time)
    ? time
    : time === 'reaction'
      ? 'R'
      : time === 'free'
        ? 'F'
        : isRangeTime
          ? time.replace(/\s*(?:or|to)\s*/i, '–')
          : null;

  const defense = spellForMeta.system?.defense?.save;
  const overlaySave = defense?.statistic
    ? defense
    : (Object.values(spellForMeta.system?.overlays ?? {}) as Any[]).find((ov) => ov?.system?.defense?.save?.statistic)?.system?.defense?.save;
  const ranked = rankedSpellFields(spellForMeta.system, castRank);
  const area = ranked?.area;
  let variants: SpellVariantView[] = [];
  try {
    variants = await spellVariantsOf(spellForMeta, castRank, false);
  } catch {
    variants = [];
  }
  const hasVariantDamage = variants.some((v) => v.hasDamage);
  const attack = traits.includes('attack') || spellForMeta.system?.defense?.passive?.statistic === 'ac';
  const damage = Object.keys(spellForMeta.system?.damage ?? {}).length > 0 || hasVariantDamage;
  const damageKind = spellDamageKindOf(spellForMeta);
  const save = overlaySave?.statistic
    ? { statistic: String(overlaySave.statistic), basic: Boolean(overlaySave.basic), dc: stats.dc }
    : null;
  const mech = resolveSpellMechanics(spellForMeta, castRank);
  const sustained = Boolean(spellForMeta.system?.duration?.sustained);
  const expandableAura = Boolean(detectExpandingAuraSpell(spellForMeta));
  const counteract = Boolean(mech.counteract || detectSpellCounteract(spellForMeta));
  const summon = mech.summon ?? spellSummonInfo(spellForMeta, castRank);
  const canApplyEffect = Boolean(
    spellDocCanApplyEffect(doc) ||
    mech.directEffects.effectUuids.length ||
    mech.directEffects.syntheticEffect ||
    mech.directEffects.tempHp ||
    mech.directEffects.conjuredShield,
  );
  const maxTargets = mech.maxTargets ?? spellFixedMaxTargets(spellForMeta);
  const areaText = area?.type ? `${AREA_LABELS[String(area.type)] ?? String(area.type)} ${area.value ?? ''} фт`.trim() : null;
  const areaShape = areaShapeOf(area);
  const areaEffect = areaEffectOf(spellForMeta);
  const range = rangeFeet(ranked?.range);
  const hasCombatAction = Boolean(attack || save || damage || sustained || expandableAura || counteract || summon);

  return {
    uuid: String(doc.uuid ?? spellUuid),
    slug: String(doc.slug ?? doc.system?.slug ?? '') || null,
    name: String(opts.nameOverride ?? doc.name ?? ''),
    rank: isCantrip ? 0 : castRank,
    baseRank,
    cost,
    glyph,
    cantrip: isCantrip,
    ...(opts.spent ? { spent: true } : {}),
    attack,
    targetsAc: attack,
    damage,
    damageKind,
    save,
    area: areaText,
    areaShape,
    range,
    ...(canApplyEffect ? { canApplyEffect: true } : {}),
    areaEffect,
    sustained,
    ...(expandableAura ? { expandableAura: true } : {}),
    ...(counteract ? { counteract: true } : {}),
    ...(maxTargets ? { maxTargets } : {}),
    ...(variants.length ? { variants } : {}),
    summon,
    dc: stats.dc,
    attackMod: stats.attack,
    hasCombatAction,
    castChannel: mech.castChannel,
    ...(canApplyEffect ? { hasDirectEffect: true } : {}),
    ...(mech.choices.length || mech.directEffects.effectSelection === 'choose-one' ? { hasChoices: true } : {}),
    ...(mech.incarnate ? { isIncarnate: true } : {}),
    ...(mech.tabletopHint ? { tabletopHint: mech.tabletopHint } : {}),
    auditStatus: mech.auditStatus,
  };
}
