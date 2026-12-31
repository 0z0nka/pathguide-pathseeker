/**
 * Автоматическое наложение состояний, эффектов и продолжительного урона после спасбросков заклинаний (Блок 4.2).
 *
 * Разбирает описание заклинания на 4 степени успеха (Критический успех / Успех / Провал / Критический провал)
 * либо однострочный формат с учётом усиления ранга и фраз «Как при провале, но…» / «As failure, except…»,
 * и применяет точные последствия к каждой цели по её итоговой степени успеха.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { resolveSpellMechanics } from './spell-catalog.ts';
import { plainText as readableText, addHeightenFormula, heightenState, parseAfflictionFromHtml, persistentRolls, splitHeightened, withRank } from '@lodge/data';
import { effectIds, replaceRepeatedEffects } from './actions.ts';
import { applyAffliction } from './afflictions.ts';
import {
  applyActivationConditions,
  extractConditionsFromHtml,
  extractTierEffectUuids,
  parseEffectDurationText,
  type ActivationConditionEffect,
  type SaveOutcomeKey,
} from './activations.ts';
import { fromUuidSync } from '../foundry/runtime.ts';
import { deepClone, type Any } from '../foundry/utils.ts';
import { heightenedSource } from './spellcasting.ts';

const G = globalThis as Any;

/** Упоминание стадии при лечении не создаёт недуг. Нужны описания самих стадий. */
export function hasAfflictionStages(spell: Any): boolean {
  const html = String(spell?.system?.description?.value ?? '');
  return /<strong>\s*(?:Stage|Стадия)\s+1\b/i.test(html) && /<strong>\s*(?:Stage|Стадия)\s+2\b/i.test(html);
}

export interface SpellSavePersistentSpec {
  formula: string;
  damageType: string;
  dc?: number;
}

export interface SpellSaveTier {
  conditions: ActivationConditionEffect[];
  effectUuids: string[];
  persistent: SpellSavePersistentSpec[];
  damageMultiplier?: number | null;
  afflictionUuid?: string | null;
  afflictionStartStage?: number | null;
}

export interface SpellSaveOutcomeSpec {
  outcomes: Partial<Record<SaveOutcomeKey, SpellSaveTier>>;
  hasIncapacitation: boolean;
  sustained: boolean;
}

const OUTCOME_HEADING_RE =
  /<p>\s*<strong>\s*(Критический\s+успех|Critical\s+Success|Успех|Success|Критический\s+провал|Critical\s+Failure|Провал|Failure)\s*:?\s*<\/strong>\s*:?/gi;

const DAMAGE_TYPE_LABELS_RU: Record<string, string> = {
  acid: 'кислотой',
  bleed: 'кровотечением',
  cold: 'холодом',
  electricity: 'электричеством',
  fire: 'огнём',
  mental: 'ментальным уроном',
  poison: 'ядом',
  sonic: 'звуком',
  spirit: 'духовным уроном',
  vitality: 'жизненностью',
  void: 'пустотой',
  force: 'силой',
  bludgeoning: 'дробящим',
  piercing: 'колющим',
  slashing: 'рубящим',
};

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function mapOutcomeHeading(raw: string): SaveOutcomeKey {
  const lower = raw.toLowerCase();
  if ((lower.includes('критическ') && lower.includes('успех')) || (lower.includes('critical') && lower.includes('success'))) {
    return 'criticalSuccess';
  }
  if ((lower.includes('критическ') && lower.includes('провал')) || (lower.includes('critical') && lower.includes('failure'))) {
    return 'criticalFailure';
  }
  if (lower.includes('успех') || lower.includes('success')) return 'success';
  return 'failure';
}

function doublePersistentFormula(formula: string): string {
  const trimmed = formula.trim();
  const dice = /^(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?$/i.exec(trimmed);
  if (dice) {
    const count = Number(dice[1]) * 2;
    const flat = dice[4] ? Number(dice[4]) * 2 : 0;
    return flat > 0 ? `${count}d${dice[2]}${dice[3]}${flat}` : `${count}d${dice[2]}`;
  }
  if (/^\d+$/.test(trimmed)) return String(Number(trimmed) * 2);
  return `2*(${trimmed})`;
}

function scalePersistentForSpell(
  formula: string,
  spell: Any,
  castRank: number,
  baseRank: number,
): string {
  const h = spell?.system?.heightening;
  if (h?.type === 'fixed' && h.levels && typeof h.levels === 'object') {
    const cleanOrig = formula.replace(/\s+/g, '');
    let matchedId: string | null = null;
    for (const [id, entry] of Object.entries((spell?.system?.damage ?? {}) as Record<string, Any>)) {
      if (entry?.category === 'persistent' && String(entry?.formula ?? '').replace(/\s+/g, '') === cleanOrig) {
        matchedId = id;
        break;
      }
    }
    let bestFormula = formula;
    const ranks = Object.keys(h.levels)
      .map(Number)
      .filter((r) => Number.isFinite(r) && r <= castRank)
      .sort((a, b) => a - b);
    for (const r of ranks) {
      const lvlDmg = h.levels[String(r)]?.damage;
      if (!lvlDmg || typeof lvlDmg !== 'object') continue;
      if (matchedId && lvlDmg[matchedId]?.formula) {
        bestFormula = String(lvlDmg[matchedId].formula);
      } else {
        for (const entry of Object.values(lvlDmg as Record<string, Any>)) {
          if (entry?.category === 'persistent' && entry?.formula) bestFormula = String(entry.formula);
        }
      }
    }
    if (bestFormula !== formula) return bestFormula;
  }
  if (h?.type === 'interval' && h.interval) {
    const times = Math.max(0, Math.floor((castRank - baseRank) / Number(h.interval)));
    if (times > 0) {
      for (const [id, entry] of Object.entries((spell?.system?.damage ?? {}) as Record<string, Any>)) {
        if (entry?.category === 'persistent' && String(entry?.formula ?? '').replace(/\s+/g, '') === formula.replace(/\s+/g, '')) {
          const add = String(h.damage?.[id] ?? '');
          if (add && add !== '0') return addHeightenFormula(formula, add, times);
        }
      }
    }
  }
  const html = String(spell?.system?.description?.value ?? '');
  if (html && castRank > baseRank) {
    const { rows } = splitHeightened(html);
    const st = heightenState(rows, castRank, baseRank);
    for (const row of st.rows) {
      if (!row.active) continue;
      const plain = plainText(row.html);
      const m = /(?:продолжительн\w*\s+урон\w*[^.\d]*увеличивается\s+на|persistent\s+(?:[a-z]+\s+)?damage\s+increases\s+by)\s+(\d+d\d+(?:\s*\+\s*\d+)?|\d+)/i.exec(plain);
      if (m) {
        const mult = row.kind === 'interval' ? Math.max(1, row.times) : 1;
        return addHeightenFormula(formula, m[1]!, mult);
      }
    }
  }
  return formula;
}

function extractPersistentFromHtml(
  html: string,
  spell: Any,
  castRank: number,
  baseRank: number,
): SpellSavePersistentSpec[] {
  const out: SpellSavePersistentSpec[] = [];
  for (const item of persistentRolls(html)) {
    const damageType = item.types[0] ?? 'untyped';
    if (!item.formula || !damageType) continue;
    const scaled = scalePersistentForSpell(item.formula, spell, castRank, baseRank);
    if (!out.some((x) => x.damageType === damageType && x.formula === scaled)) {
      out.push({ formula: scaled, damageType });
    }
  }
  return out;
}

function filterConditionsForSpell(
  conditions: ActivationConditionEffect[],
  rawHtml: string,
): ActivationConditionEffect[] {
  const plain = plainText(rawHtml);
  const hasExplicitFrightenedDuration = /(?:напуган|испуган|frightened)[^.;]*?(?:\d+\s*(?:мин|час|раунд|min|hour|round)|до\s+конца|until)/i.test(plain);
  return conditions.map((c) => {
    // «Испуган» по умолчанию сам снижается на 1 в конце каждого хода цели — не зажимаем его таймером 1 раунда.
    if (c.slug === 'frightened' && !hasExplicitFrightenedDuration) {
      const copy: ActivationConditionEffect = { slug: c.slug, ...(c.value !== undefined ? { value: c.value } : {}) };
      return copy;
    }
    return c;
  });
}

function filterSpellEffectUuids(uuids: string[]): string[] {
  // Отсекаем эффекты-носители аур кастера (их накладывает не спасбросок цели, а сам кастер).
  return uuids.filter((uuid) => {
    const doc = fromUuidSync(uuid);
    const rules: Any[] = Array.isArray(doc?.system?.rules) ? doc.system.rules : [];
    const hasAura = rules.some((r) => r?.key === 'Aura');
    return !hasAura;
  });
}

function parseTierDamageMultiplier(body: string): number | null {
  let pt = plainText(body);
  if (!pt) return null;
  // Убираем отрицание продолжительного урона, чтобы «half damage and no persistent damage» не дало 0.
  pt = pt
    .replace(/\bno\s+persistent(?:\s+[a-z]+)?\s+damage\b/gi, '')
    .replace(/\bбез\s+продолжительн\w*(?:\s+[а-яё]+)?\s+урон\w*/gi, '')
    .replace(/\bне\s+получает\s+продолжительн\w*(?:\s+[а-яё]+)?\s+урон\w*/gi, '');
  if (/(?:половину?\s+(?:обычного\s+|начального\s+|от\s+)?(?:(?:и|или)\s+продолжительн\w*\s+)?(?:[а-яё]+\s+)?урон|вдвое\s+меньше\s+(?:[а-яё]+\s+)?урон|half\s+(?:the\s+)?(?:initial\s+)?(?:(?:and|or)\s+persistent\s+)?(?:[a-z]+\s+)?damage|\btakes\s+half\b)/i.test(pt)) {
    return 0.5;
  }
  if (/(?:двойн\w*\s+(?:начальн\w*\s+)?(?:(?:и|или)\s+продолжительн\w*\s+)?(?:[а-яё]+\s+)?урон|удвоенн\w*\s+(?:начальн\w*\s+)?(?:(?:и|или)\s+продолжительн\w*\s+)?(?:[а-яё]+\s+)?урон|вдвое\s+больше\s+(?:[а-яё]+\s+)?урон|урон\w*\s+удваивается|double\s+(?:the\s+)?(?:initial\s+)?(?:(?:and|or)\s+persistent\s+)?(?:[a-z]+\s+)?damage|twice\s+(?:the\s+|as\s+much\s+)?damage|damage\s+(?:is|are)\s+doubled)/i.test(pt)) {
    return 2;
  }
  if (/^(?:существо|цель|the\s+creature|the\s+target)\s+(?:невредим|не\s+подверг|is\s+unaffected)|\bunaffected\b|\btakes\s+no(?:\s+(?:initial\s+)?(?:[a-z]+\s+)?)?damage\b|\bno\s+damage\b|не\s+получает(?:\s+начальн\w*)?(?:\s+[а-яё]+)?\s+урон|без\s+урона/i.test(pt)) {
    return 0;
  }
  if (/(?:полн\w*\s+(?:начальн\w*\s+)?(?:(?:и|или)\s+продолжительн\w*\s+)?(?:[а-яё]+\s+)?урон|получает\s+(?:обычн\w*\s+|начальн\w*\s+)?(?:[а-яё]+\s+)?урон|получает\s+повреждени|\bfull\s+(?:initial\s+)?(?:(?:and|or)\s+persistent\s+)?(?:[a-z]+\s+)?damage\b|\btakes\s+(?:the\s+)?(?:initial\s+)?(?:[a-z]+\s+)?damage\b|\bdamaged\s+(?:once|immediately)\b)/i.test(pt)) {
    return 1;
  }
  return null;
}

/** Разбирает множители урона по 4 степеням успеха из описания заклинания (в т.ч. для не-простых спасбросков вроде «Взрыва звука»). */
export function parseSpellSaveDamageMultipliers(
  spell: Any,
  castRank: number,
  options: { overlayId?: string | null; variantId?: string | null } = {},
): Partial<Record<SaveOutcomeKey, number>> | null {
  if (!spell) return null;
  const overlay = options.overlayId ? spell.system?.overlays?.[options.overlayId]?.system : null;
  const basicSave = Boolean(overlay?.defense?.save?.basic ?? spell?.system?.defense?.save?.basic);
  if (basicSave) {
    return { criticalSuccess: 0, success: 0.5, failure: 1, criticalFailure: 2 };
  }
  const mech = resolveSpellMechanics(spell, castRank);
  if (Object.keys(mech.saveOutcomes).length) {
    const mOut: Partial<Record<SaveOutcomeKey, number>> = {};
    let hasCatalogMult = false;
    for (const key of ['criticalSuccess', 'success', 'failure', 'criticalFailure'] as const) {
      const m = mech.saveOutcomes[key]?.damageMultiplier;
      if (typeof m === 'number' && Number.isFinite(m)) {
        mOut[key] = m;
        hasCatalogMult = true;
      }
    }
    if (hasCatalogMult) {
      if (mOut.criticalSuccess === undefined) mOut.criticalSuccess = 0;
      if (mOut.success === undefined) mOut.success = 0;
      if (mOut.failure === undefined) mOut.failure = 1;
      if (mOut.criticalFailure === undefined) mOut.criticalFailure = mOut.failure;
      return mOut;
    }
  }
  const spec = parseSpellSaveOutcomes(spell, castRank, options);
  const out: Partial<Record<SaveOutcomeKey, number>> = {};
  let hasAny = false;
  for (const key of ['criticalSuccess', 'success', 'failure', 'criticalFailure'] as const) {
    const m = spec.outcomes[key]?.damageMultiplier;
    if (typeof m === 'number' && Number.isFinite(m)) {
      out[key] = m;
      hasAny = true;
    }
  }
  if (!hasAny) return null;
  // Если у провала/крит. провала множители разобрались, а для успеха ничего про урон не сказано — по умолчанию 0.
  if (out.criticalSuccess === undefined) out.criticalSuccess = 0;
  if (out.success === undefined) out.success = 0;
  if (out.failure === undefined) out.failure = 1;
  if (out.criticalFailure === undefined) out.criticalFailure = out.failure;
  return out;
}

/** Разбирает описание заклинания на автоматические последствия по каждой степени успеха спасброска. */
/** Для карточек из справочника используем те же ступени, что для предпросмотра.
 * Текст выбранного варианта и пользовательские заклинания разбираются отдельно. */
export function resolvedSaveOutcomes(spell: Any, rank: number, options: { overlayId?: string | null; variantId?: string | null } = {}): SpellSaveOutcomeSpec {
  const mech = resolveSpellMechanics(spell, rank);
  const customText = options.overlayId && spell.system?.overlays?.[options.overlayId]?.system?.description?.value;
  if (customText || !Object.keys(mech.saveOutcomes).length) return parseSpellSaveOutcomes(spell, rank, options);
  const outcomes: SpellSaveOutcomeSpec['outcomes'] = {};
  for (const key of ['criticalSuccess','success','failure','criticalFailure'] as const) {
    const t = mech.saveOutcomes[key];
    if (!t) continue;
    outcomes[key] = { ...t, conditions: t.conditions ?? [], effectUuids: t.effectUuids ?? [], persistent: t.persistent ?? [] };
  }
  return { outcomes, hasIncapacitation: mech.hasIncapacitation, sustained: mech.sustained };
}

export function parseSpellSaveOutcomes(
  spell: Any,
  castRank: number,
  options: { overlayId?: string | null; variantId?: string | null } = {},
): SpellSaveOutcomeSpec {
  const traits: string[] = Array.isArray(spell?.system?.traits?.value) ? spell.system.traits.value : [];
  const hasIncapacitation = traits.includes('incapacitation');
  const sustained = Boolean(spell?.system?.duration?.sustained);
  const baseRank = Math.max(1, Number(spell?.baseRank ?? spell?.system?.level?.value ?? 1) || 1);
  const rank = Math.max(baseRank, Math.min(10, Math.trunc(castRank) || baseRank));
  const basicSave = Boolean(spell?.system?.defense?.save?.basic);

  let html = String(spell?.system?.description?.value ?? '');
  if (options.overlayId && spell?.system?.overlays?.[options.overlayId]?.system?.description?.value) {
    html = String(spell.system.overlays[options.overlayId].system.description.value);
  }
  const rankedHtml = withRank(html, rank, baseRank);
  const { before, rows, after } = splitHeightened(rankedHtml);
  const bodyHtml = `${before}${after ? `\n${after}` : ''}`;

  const outcomes: Partial<Record<SaveOutcomeKey, SpellSaveTier>> = {};

  OUTCOME_HEADING_RE.lastIndex = 0;
  const headings: { key: SaveOutcomeKey; start: number; bodyStart: number }[] = [];
  for (const hm of bodyHtml.matchAll(OUTCOME_HEADING_RE)) {
    headings.push({
      key: mapOutcomeHeading(hm[1]!),
      start: hm.index ?? 0,
      bodyStart: (hm.index ?? 0) + hm[0]!.length,
    });
  }

  if (headings.length > 0) {
    const rawBodies: Partial<Record<SaveOutcomeKey, string>> = {};
    for (let i = 0; i < headings.length; i++) {
      const cur = headings[i]!;
      const end = i + 1 < headings.length ? headings[i + 1]!.start : bodyHtml.length;
      const body = bodyHtml.slice(cur.bodyStart, end);
      rawBodies[cur.key] = body;
      const pt = plainText(body);
      if (/^(?:существо|цель|the\s+creature|the\s+target)\s+(?:невредим|не\s+подверг|is\s+unaffected)/i.test(pt)) {
        outcomes[cur.key] = { conditions: [], effectUuids: [], persistent: [], damageMultiplier: 0 };
        continue;
      }
      const parsedMult = parseTierDamageMultiplier(body);
      outcomes[cur.key] = {
        conditions: filterConditionsForSpell(extractConditionsFromHtml(body), body),
        effectUuids: filterSpellEffectUuids(extractTierEffectUuids(body)),
        persistent: extractPersistentFromHtml(body, spell, rank, baseRank),
        ...(parsedMult !== null ? { damageMultiplier: parsedMult } : {}),
      };
    }

    // Для одной общей порции урона описание может задавать три числа костей
    // вместо слов «половина / полный / двойной». Требуем совпадения всех трёх.
    const dice = (text: string) => [...plainText(text).matchAll(/\b(\d+)d(4|6|8|10|12)\b/gi)];
    const parts = Object.values(spell?.system?.damage ?? {}) as Any[];
    if (parts.length === 1 && !parts[0]?.category && !spell?.system?.heightening) {
      const base = /^(\d+)d(4|6|8|10|12)$/i.exec(String(parts[0]?.formula));
      const tiers = [['success', 0.5], ['failure', 1], ['criticalFailure', 2]] as const;
      if (base && tiers.every(([key, factor]) => {
        const matches = dice(rawBodies[key] ?? '');
        return matches.length === 1 && matches[0]![2] === base[2] && Number(matches[0]![1]) === Number(base[1]) * factor;
      })) {
        for (const [key, factor] of tiers) outcomes[key]!.damageMultiplier = factor;
      }
    }

    // Обработка «Как при провале, но…» / «As failure, except…»
    const inherit = (from: SaveOutcomeKey, to: SaveOutcomeKey): void => {
      const raw = rawBodies[to];
      const src = outcomes[from];
      const dst = outcomes[to];
      if (!raw || !src || !dst) return;
      const pt = plainText(raw);
      const matches =
        from === 'failure'
          ? /(?:как\s+(?:при\s+)?провале|как\s+провал|as\s+failure)/i.test(pt)
          : /(?:как\s+(?:при\s+)?успехе|как\s+успех|as\s+success)/i.test(pt);
      if (!matches) return;
      if (dst.damageMultiplier === undefined && src.damageMultiplier !== undefined) {
        dst.damageMultiplier = src.damageMultiplier;
      }
      const inheritedDur = parseEffectDurationText(rawBodies[from] ?? '');
      for (const c of dst.conditions) {
        if (!c.duration && inheritedDur && c.slug !== 'frightened') {
          c.duration = { ...inheritedDur, expiry: 'turn-start' };
        }
      }
      for (const c of src.conditions) {
        if (!dst.conditions.some((x) => x.slug === c.slug)) {
          dst.conditions.push({ ...c, ...(c.duration ? { duration: { ...c.duration } } : {}) });
        }
      }
      for (const u of src.effectUuids) {
        if (!dst.effectUuids.includes(u)) dst.effectUuids.push(u);
      }
      for (const p of src.persistent) {
        if (!dst.persistent.some((x) => x.damageType === p.damageType)) {
          dst.persistent.push({ ...p });
        }
      }
    };
    inherit('success', 'failure');
    inherit('failure', 'criticalFailure');

    // Если в тексте до ступеней указан общий продолжительный урон (напр. Acid Grip / Caustic Blast при basic save),
    // а в самой ступени failure/criticalFailure отдельного @Damage[persistent] нет — добавляем его по правилам простого спасброска.
    const introHtml = bodyHtml.slice(0, headings[0]!.start);
    const introPersistent = extractPersistentFromHtml(introHtml, spell, rank, baseRank);
    if (introPersistent.length && basicSave) {
      if (!outcomes.failure) outcomes.failure = { conditions: [], effectUuids: [], persistent: [] };
      if (!outcomes.criticalFailure) outcomes.criticalFailure = { conditions: [], effectUuids: [], persistent: [] };
      for (const p of introPersistent) {
        if (!outcomes.failure.persistent.some((x) => x.damageType === p.damageType)) {
          outcomes.failure.persistent.push({ ...p });
        }
        if (!outcomes.criticalFailure.persistent.some((x) => x.damageType === p.damageType)) {
          outcomes.criticalFailure.persistent.push({ formula: doublePersistentFormula(p.formula), damageType: p.damageType });
        }
      }
    }
  } else {
    // Однострочное описание без 4 заголовков (либо базовый спасбросок с продолжительным уроном).
    const prePart = before.split(/<hr\s*\/?>/i)[0] ?? before;
    const inlinePersistent = extractPersistentFromHtml(prePart, spell, rank, baseRank);
    const inlineEffects = filterSpellEffectUuids(extractTierEffectUuids(prePart));
    const hasSaveCondition = /(?:при\s+провале|иначе|если\s+цель\s+провали|on\s+a\s+fail|unless\s+it\s+succeeds)/i.test(plainText(prePart));
    // Две величины одного состояния в одной фразе требуют отдельных исходов.
    // Общий разбор списка состояний оставляет наибольшую величину, что неверно
    // для «... 1 при провале (или ... 2 при критическом провале)».
    const pair = /(@UUID\[Compendium\.[\w-]+\.conditionitems\.Item\.[^\]]+\]\{([a-z-]+) (\d+)\})(?: if it fails a (?:Will|Reflex|Fortitude) save)?(?:, |\s+\()or (?:@UUID\[[^\]]+\]\{)?\2 (\d+)\}? on a critical failure\b/i.exec(prePart);
    const paired = pair && /\b(?:who fail|if it fails|must succeed|on a fail)/i.test(plainText(prePart))
      ? extractConditionsFromHtml(pair[1]!)[0] : null;
    const conds = paired && pair
      ? [{ ...paired, value: Number(pair[3]) }]
      : hasSaveCondition ? filterConditionsForSpell(extractConditionsFromHtml(prePart), prePart) : [];
    if (inlinePersistent.length || inlineEffects.length || conds.length) {
      outcomes.failure = {
        conditions: conds,
        effectUuids: inlineEffects,
        persistent: inlinePersistent.map((p) => ({ ...p })),
      };
      outcomes.criticalFailure = {
        conditions: conds.map((c) => ({ ...c, ...(paired && pair ? { value: Number(pair[4]) } : {}),
          ...(c.duration ? { duration: { ...c.duration } } : {}) })),
        effectUuids: [...inlineEffects],
        persistent: inlinePersistent.map((p) => ({
          formula: basicSave ? doublePersistentFormula(p.formula) : p.formula,
          damageType: p.damageType,
        })),
      };
    }
  }

  // Применяем системные значения duration.value если у состояния на failure/criticalFailure не указана длительность, а у заклинания указано (напр. 1 minute).
  const spellDur = parseEffectDurationText(String(spell?.system?.duration?.value ?? ''));
  if (spellDur) {
    for (const key of ['failure', 'criticalFailure'] as const) {
      const tier = outcomes[key];
      if (!tier) continue;
      for (const c of tier.conditions) {
        if (!c.duration && c.slug !== 'frightened') {
          c.duration = { ...spellDur, expiry: 'turn-start' };
        }
      }
    }
  }
  // Для активных усилений текста вроде «Усиление (+2): продолжительный урон увеличивается на ...»
  void rows;

  // Проверяем структурированный продолжительный урон из system.damage (с учётом усиления, напр. «Обезвоживание»).
  const heightened = typeof spell?.toObject === 'function' ? heightenedSource(spell, rank) : null;
  let dmgMap = ((heightened?.source as Any)?.system?.damage ?? spell?.system?.damage ?? {}) as Record<string, Any>;
  if (!heightened && spell?.system?.heightening?.type === 'fixed' && spell.system.heightening.levels) {
    const ranks = Object.keys(spell.system.heightening.levels)
      .map(Number)
      .filter((r) => Number.isFinite(r) && r <= rank)
      .sort((a, b) => a - b);
    for (const r of ranks) {
      const ld = spell.system.heightening.levels[String(r)]?.damage;
      if (ld && typeof ld === 'object') dmgMap = { ...dmgMap, ...ld };
    }
  }
  const structuredPersistent: SpellSavePersistentSpec[] = [];
  for (const entry of Object.values(dmgMap)) {
    if (entry?.category === 'persistent' && entry?.formula && entry?.type) {
      const scaled = scalePersistentForSpell(String(entry.formula), spell, rank, baseRank);
      const damageType = String(entry.type);
      if (!structuredPersistent.some((p) => p.damageType === damageType && p.formula === scaled)) {
        structuredPersistent.push({ formula: scaled, damageType });
      }
    }
  }
  if (structuredPersistent.length) {
    const isBasicForPersistent =
      basicSave || /(?:простым?\s+спасброск|basic\s+(?:fortitude|reflex|will)\s+save)/i.test(plainText(before));
    if (!outcomes.failure) outcomes.failure = { conditions: [], effectUuids: [], persistent: [] };
    if (!outcomes.criticalFailure) outcomes.criticalFailure = { conditions: [], effectUuids: [], persistent: [] };
    for (const p of structuredPersistent) {
      if (!outcomes.failure.persistent.some((x) => x.damageType === p.damageType)) {
        outcomes.failure.persistent.push({ ...p });
      }
      if (!outcomes.criticalFailure.persistent.some((x) => x.damageType === p.damageType)) {
        outcomes.criticalFailure.persistent.push({
          formula: isBasicForPersistent ? doublePersistentFormula(p.formula) : p.formula,
          damageType: p.damageType,
        });
      }
    }
  }

  // Многоступенчатые недуги (Stage 1) автоматически привязываются к failure (стадия 1) и criticalFailure (стадия 2).
  if (hasAfflictionStages(spell)) {
    const affUuid = String(spell?.uuid ?? spell?._stats?.compendiumSource ?? spell?.flags?.core?.sourceId ?? '');
    if (affUuid.startsWith('Compendium.')) {
      if (!outcomes.failure) outcomes.failure = { conditions: [], effectUuids: [], persistent: [] };
      if (!outcomes.criticalFailure) outcomes.criticalFailure = { conditions: [], effectUuids: [], persistent: [] };
      outcomes.failure.afflictionUuid = affUuid;
      outcomes.failure.afflictionStartStage = 1;
      outcomes.criticalFailure.afflictionUuid = affUuid;
      outcomes.criticalFailure.afflictionStartStage = 2;
    }
  }

  return { outcomes, hasIncapacitation, sustained };
}

/** Применяет все последствия одной степени успеха спасброска заклинания к цели. */
export async function applySpellSaveTier(
  receiver: Any,
  origin: Any,
  spell: Any,
  castRank: number,
  tier: SpellSaveTier | undefined,
  sustained: boolean,
  options: { nowSeconds?: number; casterDc?: number | null } = {},
): Promise<string[]> {
  if (!receiver || !tier) return [];
  const notes: string[] = [];

  if (tier.conditions.length) {
    const condNotes = await applyActivationConditions(receiver, origin, spell, tier.conditions);
    notes.push(...condNotes);
  }

  for (const uuid of tier.effectUuids) {
    const doc = fromUuidSync(uuid);
    if (!doc || doc.documentName !== 'Item') continue;
    if (doc.type === 'condition') {
      await receiver.increaseCondition(doc.slug ?? doc.system?.slug);
      notes.push(String(doc.name));
      continue;
    }
    if (doc.type !== 'effect') continue;
    const source = deepClone(doc.toObject());
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
    source.system = {
      ...(source.system ?? {}),
      level: { value: Math.max(1, Math.trunc(castRank) || 1) },
      context: {
        origin: {
          actor: origin.uuid,
          token: null,
          item: spell?.uuid ?? null,
          spellcasting: null,
          rollOptions: [],
        },
        target: { actor: receiver.uuid, token: null },
        roll: null,
      },
    };
    if (sustained && source.system.duration) {
      source.system.duration.sustained = true;
    }
    const before = effectIds(receiver);
    await receiver.createEmbeddedDocuments('Item', [source]);
    await replaceRepeatedEffects(receiver, before);
    notes.push(String(doc.name));
  }

  for (const p of tier.persistent) {
    const existing = (receiver.itemTypes?.condition ?? []).find(
      (c: Any) => c.slug === 'persistent-damage' && c.system?.persistent?.damageType === p.damageType,
    );
    const dc = p.dc && p.dc >= 1 && p.dc <= 20 ? p.dc : 15;
    if (existing) {
      await existing.update({ 'system.persistent.formula': p.formula, 'system.persistent.dc': dc });
    } else {
      const baseCond = G.game?.pf2e?.ConditionManager?.getCondition?.('persistent-damage');
      if (baseCond) {
        const source = baseCond.toObject();
        delete source._id;
        source.system = {
          ...(source.system ?? {}),
          persistent: { formula: p.formula, damageType: p.damageType, dc },
        };
        await receiver.createEmbeddedDocuments('Item', [source]);
      }
    }
    const typeRu = DAMAGE_TYPE_LABELS_RU[p.damageType] ?? p.damageType;
    notes.push(`продолж. урон ${typeRu} ${p.formula}`);
  }

  // Наложение многоступенчатого недуга (болезнь / яд / проклятие) из заклинания.
  if (tier.afflictionUuid) {
    const spellDoc = fromUuidSync(tier.afflictionUuid) ?? spell;
    const descHtml = String(spellDoc?.system?.description?.value ?? spell?.system?.description?.value ?? '');
    const spellTraits: string[] = Array.isArray(spellDoc?.system?.traits?.value)
      ? spellDoc.system.traits.value
      : Array.isArray(spell?.system?.traits?.value)
        ? spell.system.traits.value
        : [];
    const saveStat = String(spellDoc?.system?.defense?.save?.statistic ?? spell?.system?.defense?.save?.statistic ?? 'fortitude');
    const defaultSave = (saveStat === 'reflex' || saveStat === 'will' ? saveStat : 'fortitude') as 'fortitude' | 'reflex' | 'will';
    const parsedAff = parseAfflictionFromHtml(String(spellDoc?.name ?? spell?.name ?? 'Недуг'), 'spell', [descHtml], spellTraits, tier.afflictionUuid, {
      defaultSave,
      defaultDc: options.casterDc ?? 15,
      rank: castRank,
    });
    if (parsedAff) {
      const dcVal = options.casterDc && options.casterDc > 0 ? Math.trunc(options.casterDc) : (parsedAff.dc ?? 15);
      const startStage = Math.max(1, Math.trunc(tier.afflictionStartStage ?? 1));
      const applied = await applyAffliction(
        receiver,
        {
          ...parsedAff,
          dc: dcVal,
          onsetStartStage: startStage,
          revealed: true,
        },
        options.nowSeconds ?? Math.floor(Date.now() / 1000),
      );
      if (startStage > 1 && applied.stage > 0 && applied.stage < startStage && applied.stages.length >= startStage) {
        const list = (receiver.flags?.lodge?.afflictions ?? []) as Any[];
        const found = list.find((a) => a.id === applied.id);
        if (found) {
          found.stage = startStage;
          await receiver.update({ 'flags.lodge.afflictions': list });
        }
      }
      notes.push(`недуг «${parsedAff.name}» (стадия ${startStage}, КС ${dcVal})`);
    }
  }

  return notes;
}

/** Определяет, является ли актёр нежитью или существом с исцелением пустотой (Void Healing). */
export function isNonlivingConstruct(actor: Any): boolean {
  // Живые конструкты (например, автоматоны) могут получать обычное лечение.
  if (actor?.modeOfBeing === 'living' || actor?.modeOfBeing === 'undead') return false;
  return actor?.modeOfBeing === 'construct' || actor?.traits?.has?.('construct') || actor?.system?.traits?.value?.includes?.('construct') || false;
}

export function isVoidHealingOrUndead(actor: Any): boolean {
  if (!actor) return false;
  if (actor.traits?.has?.('undead')) return true;
  const rawTraits: unknown = actor.system?.traits?.value;
  if (Array.isArray(rawTraits) && rawTraits.some((t) => String(t).toLowerCase() === 'undead')) return true;
  if (actor.attributes?.hp?.negativeHealing === true || actor.system?.attributes?.hp?.negativeHealing === true) return true;
  const items: Any[] = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  return items.some((it) => {
    const slug = String(it?.slug ?? it?.system?.slug ?? '').toLowerCase();
    return slug === 'negative-healing' || slug === 'void-healing';
  });
}

/** Множитель урона по результату спасброска заклинания (учитывает разобранные ступени не-простых спасбросков и «Позитивную настройку»). */
export function spellSaveDamageMultiplier(
  spellSlug: string | null | undefined,
  basic: boolean,
  outcome: SaveOutcomeKey | null | undefined,
  customMultipliers?: Partial<Record<SaveOutcomeKey, number>> | null,
): number {
  if (!outcome) return 0;
  if (customMultipliers && typeof customMultipliers[outcome] === 'number' && Number.isFinite(customMultipliers[outcome])) {
    return customMultipliers[outcome]!;
  }
  if (spellSlug) {
    const slugMult = resolveSpellMechanics({ system: { slug: spellSlug } }, 1).saveOutcomes[outcome]?.damageMultiplier;
    if (typeof slugMult === 'number' && Number.isFinite(slugMult)) return slugMult;
  }
  if (basic) {
    if (outcome === 'criticalSuccess') return 0;
    if (outcome === 'success') return 0.5;
    if (outcome === 'criticalFailure') return 2;
    return 1;
  }
  return outcome === 'failure' || outcome === 'criticalFailure' ? 1 : 0;
}

/** Текстовый предпросмотр последствий спасброска заклинания для окна подтверждения (без изменения актёра). */
/** Для решений ведущего показываем текст именно выпавшей степени, включая продолжение «как при провале». */
export function spellTableRuling(spell: Any, rank: number, outcome: SaveOutcomeKey, overlayId?: string | null): string | null {
  const sys = spell?.system;
  const text = sys?.overlays?.[overlayId ?? '']?.system?.description?.value ?? sys?.description?.value;
  if (!text || !/[а-яё]/i.test(text)) return null;
  const { before } = splitHeightened(withRank(text, rank, Math.max(1, Number(sys.level?.value ?? 1))));
  const rows = [...before.matchAll(new RegExp(OUTCOME_HEADING_RE.source, OUTCOME_HEADING_RE.flags))];
  const bodyFor = (key: SaveOutcomeKey) => {
    const index = rows.findIndex((m) => mapOutcomeHeading(m[1]!) === key);
    const head = rows[index];
    if (!head) return '';
    const html = before.slice(head.index! + head[0].length, rows[index + 1]?.index ?? before.length);
    return readableText(html.replace(/@UUID\[([^\]]+)\](?!\{)/g, (_, id) => fromUuidSync(id)?.name ?? '')
      .replace(/@Damage\[([^\[\]]+)\[[^\]]+\]\]/g, '$1'));
  };
  let body = bodyFor(outcome);
  if (!body) return null;
  if (outcome !== 'failure' && /как (?:при )?провал/i.test(body)) body = bodyFor('failure') + ' ' + body;
  if (outcome !== 'success' && /как (?:при )?успех/i.test(body)) body = bodyFor('success') + ' ' + body;
  if (/@|\[\[/i.test(body)) return null;
  return body.trim();
}

export function previewSpellSaveOutcomeNotes(
  spell: Any,
  castRank: number,
  outcome: SaveOutcomeKey,
  options: { overlayId?: string | null; variantId?: string | null } = {},
): string[] {
  const out: string[] = [];
  const condNameRu = (s: string): string => String(G.game?.pf2e?.ConditionManager?.getCondition?.(s)?.name ?? s);

  const mech = resolveSpellMechanics(spell, castRank);
  const catalogTier = mech.saveOutcomes[outcome];
  if (catalogTier?.endsSpell) out.push('заклинание завершается');
  if (catalogTier?.recurring?.note) out.push(catalogTier.recurring.note);
  else if (catalogTier?.recurring?.formula) {
    out.push(`поддержание: +${catalogTier.recurring.formula}${catalogTier.recurring.doubled ? ' ×2' : ''} в конце каждого хода`);
  }

  const spec = resolvedSaveOutcomes(spell, castRank, options);
  const tier = spec.outcomes[outcome];
  if (!out.length && !tier?.afflictionUuid && !tier?.conditions?.length && !tier?.persistent?.length && !tier?.effectUuids?.length) {
    const note = spellTableRuling(spell, castRank, outcome, options.overlayId);
    if (note) out.push('За столом — ' + note);
  }
  if (!tier) return out;
  if (tier.afflictionUuid) {
    out.push(`недуг «${String(spell?.name ?? 'недуг')}» (стадия ${tier.afflictionStartStage ?? 1})`);
  }
  for (const c of tier.conditions) {
    const name = condNameRu(c.slug);
    const val = c.value ? ` ${c.value}` : '';
    const dur = c.duration
      ? c.duration.unit === 'minutes'
        ? ` (${c.duration.value} мин.)`
        : c.duration.unit === 'rounds'
          ? ` (${c.duration.value} р.)`
          : c.duration.unit === 'hours'
            ? ` (${c.duration.value} ч.)`
            : ''
      : '';
    out.push(`${name}${val}${dur}`);
  }
  for (const uuid of tier.effectUuids) {
    const doc = fromUuidSync(uuid);
    if (doc?.name) out.push(String(doc.name));
  }
  for (const p of tier.persistent) {
    const typeRu = DAMAGE_TYPE_LABELS_RU[p.damageType] ?? p.damageType;
    out.push(`продолж. урон ${p.formula} ${typeRu}`);
  }
  return out;
}
