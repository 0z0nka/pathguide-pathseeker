/**
 * Разбор и автоматика способностей существ (NPC):
 * - спасброски от способностей («Облако спор», «Споры» и др., с разрешением ссылок на другую способность того же существа);
 * - строго по правилам PF2e: продолжительный урон на спасброске удваивается при крит. провале ТОЛЬКО для простого спасброска;
 * - сопутствующие эффекты, привязанные к продолжительному урону (напр. «Ограничение зрения 20 фт» у Грибного лешего);
 * - точечные эффекты ударов (`attackEffects`, яды, болезни, споры) — срабатывают при реальном уроне > 0;
 * - посмертные способности (при падении с >0 до 0 ОЗ, напр. «Зелёный взрыв» Грибного лешего, «Предсмертный взрыв» Стервятника-сердцееда).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { expandLocalizeTags, parseAfflictionFromHtml, persistentRolls, type AfflictionSave, type ParsedAffliction } from '@lodge/data';
import { applyActivationConditions, detectStackingMetaForSlug, extractConditionsFromHtml, type ActivationConditionEffect, type SaveOutcomeKey } from './activations.ts';
import { applyAffliction } from './afflictions.ts';

type Any = any;

export interface NpcPersistentSpec {
  formula: string;
  damageType: string;
  dc: number;
  /** Привязан ли к этому урону сопутствующий эффект (напр. ухудшение зрения у Грибного лешего). */
  linkedEffect?: {
    name: string;
    description: string;
    visionFeet: number;
  } | null;
}

export interface NpcSaveOutcomeSpec {
  name: string;
  actionSlug?: string | null;
  actionId?: string | null;
  statistic: AfflictionSave;
  dc: number;
  basic: boolean;
  incapacitation?: boolean;
  requiresDamage?: boolean;
  damageFormula: string | null;
  damageTypes: string[];
  persistent: NpcPersistentSpec[];
  conditions: ActivationConditionEffect[];
  affliction: ParsedAffliction | null;
  /** Если эффект прямо описан для крит. провала (напр. старая версия со зрением 10 фт). */
  critFailVisionFeet: number | null;
  /** Обычное ухудшение зрения при провале (20 фт для Спор Лешего). */
  failVisionFeet: number | null;
  /** Нужно ли удваивать продолжительный урон на крит. провале (строго только для basic save или явного текста). */
  doublePersistentOnCritFail: boolean;
  /** Последствия по конкретным степеням успеха (для аур вроде «Устрашающего присутствия» и «Зловония»). */
  tiers?: Partial<Record<SaveOutcomeKey, { conditions: ActivationConditionEffect[]; unaffected?: boolean }>> | null;
}

export interface AutoCriticalStrikeEffect {
  name: string;
  actionId: string;
  actionSlug: string;
  requiresDamage: boolean;
  conditions: ActivationConditionEffect[];
  persistent: NpcPersistentSpec[];
}

export interface TriggeredStrikeEffect {
  gear?:import('./gear-hit.ts').GearTrigger;
  name: string;
  actionId: string | null;
  sourceActorId: string;
  targetId: string;
  statistic: AfflictionSave;
  dc: number;
  basic: boolean;
  triggerKind?: 'damage' | 'critical';
  affliction: ParsedAffliction | null;
  npcSave: NpcSaveOutcomeSpec | null;
}

export interface DeathAbilitySpec {
  id: string;
  name: string;
  description: string;
  shape: 'emanation' | 'burst' | 'cone' | 'line' | null;
  distance: number | null;
  /** Лечение (напр. 2d8 у «Зелёного взрыва»). */
  healFormula: string | null;
  /** Урон (напр. 5d6 рубящего у «Предсмертного взрыва»). */
  damageFormula: string | null;
  damageTypes: string[];
  /** Спасбросок, если есть. */
  save: { statistic: AfflictionSave; dc: number; basic: boolean } | null;
  /** Фильтр по признаку существа (напр. 'fungus' у «Зелёного взрыва»). */
  targetTrait: string | null;
  targetTraitLabel: string | null;
  /** Создаёт ли область сложную местность. */
  difficultTerrain: boolean;
}

const SAVE_MAP: Record<string, AfflictionSave> = {
  fortitude: 'fortitude',
  fort: 'fortitude',
  стойкость: 'fortitude',
  стойкости: 'fortitude',
  reflex: 'reflex',
  ref: 'reflex',
  рефлекс: 'reflex',
  реакция: 'reflex',
  реакции: 'reflex',
  will: 'will',
  воля: 'will',
  воли: 'will',
};

const TRAIT_FILTER_LABELS: Record<string, string> = {
  fungus: 'грибковые',
  fungi: 'грибковые',
  plant: 'растительные',
  undead: 'нежить',
  living: 'живые',
  fiend: 'бесы',
  celestial: 'небожители',
  construct: 'конструкты',
  ooze: 'слизи',
};

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function normSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’'"«»()]/g, '')
    .replace(/[^a-zа-яё0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '');
}

function parseVisionReduction(plain: string): { failFeet: number | null; critFailFeet: number | null } {
  const m =
    /(?:see\s+only\s+within|vision\s+(?:range\s+)?reduced\s+to|видеть\s+только\s+на\s+расстоянии|зрение[^.]*?(?:до|на\s+расстоянии))\s*(\d+)\s*(?:feet|ft|фут|фт)/i.exec(
      plain,
    );
  const failFeet = m ? Number(m[1]) : null;
  const cm =
    /(?:critical\s+failure|критическ\w*\s+провале)[^.()]*?(\d+)\s*(?:feet|ft|фут|фт)|\((\d+)\s*(?:feet|ft|фут|фт)[^)]*(?:critical\s+failure|критическ\w*\s+провале)/i.exec(
      plain,
    );
  const critFailFeet = cm ? Number(cm[1] ?? cm[2]) : null;
  return {
    failFeet: failFeet && Number.isFinite(failFeet) ? failFeet : null,
    critFailFeet: critFailFeet && Number.isFinite(critFailFeet) ? critFailFeet : null,
  };
}

function expandNpcLocalize(html: string): string {
  if (!html || !html.includes('@Localize[')) return html;
  const G = globalThis as Any;
  return expandLocalizeTags(html, (key) => {
    const val = G.game?.i18n?.localize?.(key);
    return typeof val === 'string' && val && val !== key ? val : undefined;
  });
}

function ruWordStem(word: string): string {
  const low = word.toLowerCase();
  const stripped = low.replace(
    /(?:овое|евое|овый|евый|овая|евая|овые|евые|овой|евой|ого|его|ому|ему|ым|им|ом|ем|ая|яя|ое|ее|ий|ый|ой|ые|ие|ых|их|ам|ям|ах|ях|а|я|у|ю|ы|и|е|о)$/,
    '',
  );
  if (stripped.length >= 4) return stripped;
  return low.slice(0, Math.min(4, low.length));
}

function findReferencedAction(actor: Any, selfItem: Any, html: string): Any | null {
  const plain = stripTags(html);
  // «same DC and effect as its Spore Cloud ability» / «с тем же КС и эффектом, что и у его умения "Споровое облако"»
  const sameRef = /(?:same\s+(?:dc\s+and\s+)?effect\s+as\s+(?:its|the)\s+|эффектом?,?\s+что\s+и\s+у\s+(?:его\s+|её\s+)?(?:умения|способности)\s+[«"']?)([^«»"'.,;()]+?)(?:\s+ability|\s+умения|[»"']|\.|$)/i.exec(
    plain,
  );
  const actions: Any[] = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  const candidates = actions.filter((a) => a.id !== selfItem?.id);

  if (sameRef) {
    const needle = sameRef[1]!.trim().toLowerCase();
    if (needle) {
      const scored = candidates
        .map((a) => {
          const name = String(a.name ?? '').toLowerCase();
          const slug = String(a.slug ?? '').toLowerCase().replace(/-/g, ' ');
          let score = 0;
          if (name === needle || slug === needle) score = 100;
          else if (name.includes(needle) || needle.includes(name) || slug.includes(needle)) score = 60;
          else {
            // «споровое облако» ↔ «облако спор»
            const words = needle.split(/\s+/).filter((w) => w.length >= 4);
            const hits = words.filter((w) => {
              const stem = ruWordStem(w);
              return stem.length >= 4 && (name.includes(stem) || slug.includes(stem));
            });
            if (hits.length >= Math.min(2, words.length) && hits.length > 0) score = 40 + hits.length * 10;
          }
          return { action: a, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);
      if (scored[0]) return scored[0].action;
    }
  }

  // Фолбэк для известных связок по slug/названию (например, Споры / Spores → Облако спор / Spore Cloud у Грибного лешего).
  const selfSlug = String(selfItem?.slug ?? selfItem?.system?.slug ?? '').toLowerCase();
  const selfName = String(selfItem?.name ?? '').toLowerCase();
  if (selfSlug === 'spores' || selfName === 'споры') {
    const cloud = candidates.find((a) => {
      const s = String(a.slug ?? a.system?.slug ?? '').toLowerCase();
      const n = String(a.name ?? '').toLowerCase();
      return s.includes('spore-cloud') || (n.includes('облак') && n.includes('спор'));
    });
    if (cloud) return cloud;
  }
  return null;
}

function parseSaveCheck(html: string): { statistic: AfflictionSave; dc: number; basic: boolean } | null {
  const m = /@Check\[([^\]]+)\]/i.exec(html);
  if (m) {
    const parts = m[1]!.split('|').map((p) => p.trim());
    const first = parts[0]!.toLowerCase();
    let stat: AfflictionSave | null = SAVE_MAP[first] ?? null;
    let dc: number | null = null;
    let basic = false;
    for (const p of parts) {
      const low = p.toLowerCase();
      if (low === 'basic') basic = true;
      else if (low.startsWith('type:')) stat = SAVE_MAP[low.slice(5)] ?? stat;
      else if (low.startsWith('dc:')) dc = Number(low.slice(3));
    }
    if (stat && dc && Number.isFinite(dc) && dc > 0) {
      return { statistic: stat, dc: Math.trunc(dc), basic };
    }
  }
  const plain = stripTags(html);
  const textM = /(простой\s+спасбросок|basic\s+)?\s*(fortitude|reflex|will|стойкость|стойкости|рефлекс|реакция|реакции|воля|воли)\s*(?:save|спасбросок)?\s*(?:dc|кс|сл)?\s*(\d+)/i.exec(plain);
  if (textM) {
    const stat = SAVE_MAP[textM[2]!.toLowerCase()];
    const dc = Number(textM[3]);
    const basic = Boolean(textM[1]) || /простой|basic/i.test(plain.slice(Math.max(0, textM.index - 20), textM.index));
    if (stat && Number.isFinite(dc) && dc > 0) return { statistic: stat, dc: Math.trunc(dc), basic };
  }
  return null;
}

/** Разбирает спасбросок и последствия способности NPC (с разрешением ссылок вроде «Споры» → «Облако спор»). */
export function parseNpcActionSaveOutcome(actor: Any, actionItem: Any): NpcSaveOutcomeSpec | null {
  if (!actionItem) return null;
  const rawOwnHtml = String(actionItem.system?.description?.value ?? '');
  if (!rawOwnHtml.trim()) return null;
  const ownHtml = expandNpcLocalize(rawOwnHtml);

  const refAction = findReferencedAction(actor, actionItem, ownHtml);
  const refHtml = refAction ? expandNpcLocalize(String(refAction.system?.description?.value ?? '')) : '';
  const combinedHtml = refAction ? `${ownHtml}\n${refHtml}` : ownHtml;
  const plain = stripTags(combinedHtml);

  const traits: string[] = [
    ...(Array.isArray(actionItem.system?.traits?.value) ? actionItem.system.traits.value : []),
    ...(Array.isArray(refAction?.system?.traits?.value) ? refAction.system.traits.value : []),
  ];

  const hasIncapacitation =
    traits.includes('incapacitation') ||
    /@Check\[[^\]]*traits:[^\]]*incapacitation/i.test(combinedHtml) ||
    /incapacitation\s+trait|признак\w*\s+недееспособност/i.test(plain);

  const requiresDamage =
    /(?:when\s+[^.]{0,80}\bdamages\b|deals?\s+(?:any\s+)?damage|takes?\s+(?:any\s+)?damage|наносит\s+(?:урон|повреждени)|получает\s+урон)/i.test(
      plain,
    );

  // Проверяем, не недуг ли это (болезнь / яд / проклятие со стадиями)
  const aff = parseAfflictionFromHtml(
    String(actionItem.name ?? refAction?.name ?? 'Способность'),
    traits.includes('disease') ? 'disease' : traits.includes('curse') ? 'curse' : traits.includes('poison') ? 'poison' : null,
    [combinedHtml],
    traits,
    actionItem.uuid ?? null,
  );
  if (aff && aff.dc && aff.stages.length > 0 && (traits.includes('disease') || traits.includes('curse') || traits.includes('poison') || /stage\s*1|стадия\s*1/i.test(plain))) {
    return {
      name: String(actionItem.name ?? aff.name),
      actionSlug: String(actionItem.slug ?? actionItem.id ?? ''),
      actionId: String(actionItem.id ?? ''),
      statistic: aff.save,
      dc: aff.dc,
      basic: false,
      incapacitation: hasIncapacitation,
      requiresDamage,
      damageFormula: null,
      damageTypes: [],
      persistent: [],
      conditions: [],
      affliction: aff,
      critFailVisionFeet: null,
      failVisionFeet: null,
      doublePersistentOnCritFail: false,
    };
  }

  const check = parseSaveCheck(ownHtml) ?? (refHtml ? parseSaveCheck(refHtml) : null);
  if (!check) return null;

  const vision = parseVisionReduction(plain);
  const pers: NpcPersistentSpec[] = [];
  for (const p of persistentRolls(combinedHtml)) {
    const damageType = p.types[0] ?? 'poison';
    if (!p.formula) continue;
    if (pers.some((x) => x.damageType === damageType && x.formula === p.formula)) continue;
    pers.push({
      formula: p.formula,
      damageType,
      dc: 15,
      linkedEffect:
        vision.failFeet !== null
          ? {
              name: `${String(actionItem.name ?? refAction?.name ?? 'Споры')}: зрение до ${vision.failFeet} фт`,
              description: `Пока действует продолжительный урон (${p.formula} ${damageType}), существо видит только в пределах ${vision.failFeet} фт.`,
              visionFeet: vision.failFeet,
            }
          : null,
    });
  }

  // Разовый (не продолжительный) урон
  let damageFormula: string | null = null;
  const damageTypes: string[] = [];
  for (const dm of combinedHtml.matchAll(/@Damage\[((?:[^\[\]]|\[[^\[\]]*\])+)\]/gi)) {
    const inner = dm[1]!.split('|')[0]!.trim();
    if (/persistent/i.test(inner)) continue;
    if (/healing/i.test(inner)) continue;
    damageFormula = inner;
    for (const tm of inner.matchAll(/\[([^\]]+)\]/g)) {
      for (const tok of tm[1]!.split(',')) {
        const clean = tok.trim().toLowerCase();
        if (clean && clean !== 'splash' && clean !== 'precision' && !damageTypes.includes(clean)) damageTypes.push(clean);
      }
    }
    break;
  }

  const explicitDouble = /(?:double\s+(?:the\s+)?persistent|удваивает\w*\s+продолжительн)/i.test(plain);

  // По-ступенчатый разбор степеней успеха (Critical Success / Success / Failure / Critical Failure, EN/RU)
  // для аур и способностей со сложными таблицами исходов (напр. «Устрашающее присутствие», «Зловоние»).
  const tierHeadingRe =
    /<p>\s*<strong>\s*(Критический\s+успех|Critical\s+Success|Успех|Success|Критический\s+провал|Critical\s+Failure|Провал|Failure)\s*:?\s*<\/strong>\s*:?/gi;
  const headings: { key: SaveOutcomeKey; start: number; bodyStart: number }[] = [];
  for (const hm of combinedHtml.matchAll(tierHeadingRe)) {
    const low = hm[1]!.toLowerCase();
    const key: SaveOutcomeKey =
      (low.includes('критическ') && low.includes('успех')) || (low.includes('critical') && low.includes('success'))
        ? 'criticalSuccess'
        : (low.includes('критическ') && low.includes('провал')) || (low.includes('critical') && low.includes('failure'))
          ? 'criticalFailure'
          : low.includes('успех') || low.includes('success')
            ? 'success'
            : 'failure';
    headings.push({ key, start: hm.index ?? 0, bodyStart: (hm.index ?? 0) + hm[0]!.length });
  }
  // Разделение одноабзацных описаний без <strong>Провал</strong> (напр. «Вонь» / Stench:
  // «...получает тошноту 1 (плюс замедление 1 при критическом провале)»).
  let conditions = extractConditionsFromHtml(combinedHtml);
  const inlineCritFailRe = /(?:on\s+a\s+critical\s+failure|при\s+критическ[а-яё]*\s+провале)/i;
  let tiers: Partial<Record<SaveOutcomeKey, { conditions: ActivationConditionEffect[]; unaffected?: boolean }>> | null = null;
  const plainFullForStack = stripTags(
    combinedHtml
      .replace(/@(?:UUID|Condition)\[[^\]]+\]\{([^}]*)\}/gi, '$1')
      .replace(/@Condition\[([^\]|]+)(?:\|[^\]]*)?\]/gi, '$1'),
  );
  if (headings.length > 0) {
    tiers = {};
    for (let i = 0; i < headings.length; i++) {
      const cur = headings[i]!;
      const end = i + 1 < headings.length ? headings[i + 1]!.start : combinedHtml.length;
      const body = combinedHtml.slice(cur.bodyStart, end);
      const pt = stripTags(body);
      if (/^(?:существо|цель|the\s+creature|the\s+target)\s+(?:невредим|не\s+подверг|is\s+unaffected)/i.test(pt)) {
        tiers[cur.key] = { conditions: [], unaffected: true };
        continue;
      }
      const tierConds = extractConditionsFromHtml(body).map((c) => {
        // «Испуган» сам спадает в конце хода цели.
        if (c.slug === 'frightened') return { slug: c.slug, ...(c.value !== undefined ? { value: c.value } : {}) };
        if (!c.stacking && c.value !== undefined) {
          const st = detectStackingMetaForSlug(plainFullForStack, c.slug);
          if (st) return { ...c, stacking: st };
        }
        return c;
      });
      tiers[cur.key] = { conditions: tierConds };
    }
    // Если есть по-ступенчатые исходы, базовое поле conditions отражает провал (а не максимум из крит. провала).
    if (tiers.failure?.conditions.length) {
      conditions = tiers.failure.conditions;
    } else if (tiers.success?.conditions.length) {
      conditions = tiers.success.conditions;
    }
  } else if (inlineCritFailRe.test(combinedHtml)) {
    const parts = combinedHtml.split(/(?:<p[^>]*>|<\/p>|(?<=[.!?])\s+|\s*\(|,\s*(?:(?:а|и|плюс|также|and|plus)\s+)?(?=(?:при\s+критическ[а-яё]*\s+провале|on\s+a\s+critical\s+failure)))/i);
    const failParts: string[] = [];
    const critExtraParts: string[] = [];
    for (const part of parts) {
      if (/(?:on\s+a\s+critical\s+failure|при\s+критическ[а-яё]*\s+провале)/i.test(part)) {
        critExtraParts.push(part);
      } else {
        failParts.push(part);
      }
    }
    const failConds = extractConditionsFromHtml(failParts.join(' '));
    const critExtras = extractConditionsFromHtml(critExtraParts.join(' '));
    if (critExtras.length > 0) {
      conditions = failConds;
      const mergedCrit = [...failConds];
      for (const ex of critExtras) {
        if (!mergedCrit.some((c) => c.slug === ex.slug && (c.value ?? null) === (ex.value ?? null))) {
          mergedCrit.push(ex);
        }
      }
      tiers = {
        failure: { conditions: failConds },
        criticalFailure: { conditions: mergedCrit },
      };
    }
  }

  return {
    name: String(actionItem.name ?? refAction?.name ?? 'Способность'),
    actionSlug: String(actionItem.slug ?? actionItem.id ?? ''),
    actionId: String(actionItem.id ?? ''),
    statistic: check.statistic,
    dc: check.dc,
    basic: check.basic,
    incapacitation: hasIncapacitation,
    requiresDamage,
    damageFormula,
    damageTypes,
    persistent: pers,
    conditions,
    affliction: null,
    failVisionFeet: vision.failFeet,
    critFailVisionFeet: vision.critFailFeet,
    // Строго по правилам PF2e: для непростых спасбросков вроде «Облака спор» продолжительный урон НЕ удваивается.
    doublePersistentOnCritFail: check.basic || explicitDouble,
    ...(tiers ? { tiers } : {}),
  };
}

function doubleFormula(formula: string): string {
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

/** Применяет последствия спасброска способности NPC (с таймерами, накоплением и сбросом длительности). */
export async function applyNpcSaveOutcome(
  target: Any,
  origin: Any,
  spec: NpcSaveOutcomeSpec,
  outcome: SaveOutcomeKey,
  nowSeconds = 0,
): Promise<string[]> {
  if (!target) return [];
  const notes: string[] = [];
  const G = globalThis as Any;
  const actionItemRef = {
    id: spec.actionId ?? spec.actionSlug ?? normSlug(spec.name),
    slug: spec.actionSlug ?? normSlug(spec.name),
    name: spec.name,
    level: Number(origin?.level ?? 0) || 0,
    uuid: spec.actionId ? (origin?.items?.get?.(spec.actionId)?.uuid ?? null) : null,
  };

  const DMG_TYPE_RU: Record<string, string> = {
    acid: 'кислотой',
    bleed: 'кровотечением',
    cold: 'холодом',
    electricity: 'электричеством',
    fire: 'огнём',
    mental: 'ментальным',
    poison: 'ядом',
    sonic: 'звуком',
    spirit: 'духовным',
    vitality: 'жизненностью',
    void: 'пустотой',
    force: 'силой',
    bludgeoning: 'дробящим',
    piercing: 'колющим',
    slashing: 'рубящим',
  };
  const condNameRu = (slug: string): string =>
    String((globalThis as Any).game?.pf2e?.ConditionManager?.getCondition?.(slug)?.name ?? slug);

  // При успехе / крит. успехе проверяем: нужно ли сбросить длительность накопленного эффекта (напр., «Проклятие мудреца» Куробозу).
  const refreshExistingTimersIfNeeded = async (): Promise<void> => {
    const slugKey = String(actionItemRef.slug);
    for (const cond of spec.conditions) {
      if (!cond.stacking?.resetDurationOnRepeat) continue;
      const existingEff = (target.itemTypes?.effect ?? []).find(
        (e: Any) =>
          e.flags?.lodge?.npcSaveCondition?.actionSlug === slugKey &&
          e.flags?.lodge?.npcSaveCondition?.conditionSlug === cond.slug,
      );
      if (existingEff) {
        await existingEff.update({ 'system.start.value': nowSeconds });
        const curVal = Number(existingEff.flags?.lodge?.npcSaveCondition?.value ?? 1) || 1;
        notes.push(`длительность «${condNameRu(cond.slug)} ${curVal}» обновлена`);
      }
    }
  };

  const tier = spec.tiers?.[outcome];
  if (outcome === 'criticalSuccess' || outcome === 'success') {
    await refreshExistingTimersIfNeeded();
    if (!tier || tier.unaffected || !tier.conditions.length) return notes;
    const applied = await applyActivationConditions(target, origin, actionItemRef, tier.conditions, { nowSeconds });
    notes.push(...applied);
    return notes;
  }

  // Если это недуг (болезнь / яд / проклятие) — накладываем с учётом крит. провала (стадия 2).
  if (spec.affliction) {
    const startStage = outcome === 'criticalFailure' ? 2 : 1;
    const state = await applyAffliction(
      target,
      { ...spec.affliction, ...(startStage > 1 ? { onsetStartStage: startStage } : {}) },
      nowSeconds,
    );
    notes.push(
      state.stage === 0
        ? `наложен недуг «${state.name}» (инкубационный период)`
        : `наложен недуг «${state.name}» (стадия ${state.stage})`,
    );
    return notes;
  }

  for (const p of spec.persistent) {
    const isCrit = outcome === 'criticalFailure';
    const formula = isCrit && spec.doublePersistentOnCritFail ? doubleFormula(p.formula) : p.formula;
    const existing = (target.itemTypes?.condition ?? []).find(
      (c: Any) => c.slug === 'persistent-damage' && c.system?.persistent?.damageType === p.damageType,
    );
    if (existing) {
      await existing.update({ 'system.persistent.formula': formula, 'system.persistent.dc': p.dc });
    } else {
      const baseCond = G.game?.pf2e?.ConditionManager?.getCondition?.('persistent-damage');
      if (baseCond) {
        const source = baseCond.toObject();
        delete source._id;
        source.system = {
          ...(source.system ?? {}),
          persistent: { formula, damageType: p.damageType, dc: p.dc },
        };
        await target.createEmbeddedDocuments('Item', [source]);
      }
    }
    notes.push(`продолж. урон ${DMG_TYPE_RU[p.damageType] ?? p.damageType} ${formula}`);

    // Сопутствующий эффект (напр. «Ограничение зрения 20 фт» у Грибного лешего) — привязываем к persistentType,
    // чтобы он автоматически снимался, когда продолжительный урон заканчивается.
    if (p.linkedEffect) {
      const feet = isCrit && spec.critFailVisionFeet ? spec.critFailVisionFeet : p.linkedEffect.visionFeet;
      const effName = `${spec.name}: зрение до ${feet} фт`;
      const prevEff = (target.itemTypes?.effect ?? []).find(
        (e: Any) => e.flags?.lodge?.linkedPersistentType === p.damageType && e.flags?.lodge?.linkedSourceName === spec.name,
      );
      if (prevEff) {
        await prevEff.update({
          name: effName,
          'system.description.value': `<p>Пока действует продолжительный урон (${formula} ${p.damageType}), существо видит только в пределах ${feet} фт.</p>`,
          'flags.lodge.visionLimitFeet': feet,
        });
      } else {
        await target.createEmbeddedDocuments('Item', [
          {
            type: 'effect',
            name: effName,
            img: 'systems/pf2e/icons/conditions/dazzled.webp',
            system: {
              description: { value: `<p>Пока действует продолжительный урон (${formula} ${p.damageType}), существо видит только в пределах ${feet} фт.</p>` },
              level: { value: 0 },
              duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
              start: { initiative: null, value: 0 },
              tokenIcon: { show: true },
              rules: [],
            },
            flags: {
              lodge: {
                linkedPersistentType: p.damageType,
                linkedSourceName: spec.name,
                visionLimitFeet: feet,
              },
            },
          },
        ]);
      }
      notes.push(`зрение ограничено до ${feet} фт`);
    }
  }

  const conditionsToApply = tier ? tier.conditions : spec.conditions;
  if (conditionsToApply.length) {
    const applied = await applyActivationConditions(target, origin, actionItemRef, conditionsToApply, { nowSeconds });
    notes.push(...applied);
  }

  return notes;
}

/** Текстовый предпросмотр последствий спасброска NPC для окна подтверждения (без изменения актёра). */
export function previewNpcSaveOutcomeNotes(spec: NpcSaveOutcomeSpec, outcome: SaveOutcomeKey): string[] {
  const out: string[] = [];
  const DMG_TYPE_RU: Record<string, string> = {
    acid: 'кислотой',
    bleed: 'кровотечением',
    cold: 'холодом',
    electricity: 'электричеством',
    fire: 'огнём',
    mental: 'ментальным',
    poison: 'ядом',
    sonic: 'звуком',
    spirit: 'духовным',
    vitality: 'жизненностью',
    void: 'пустотой',
    force: 'силой',
    bludgeoning: 'дробящим',
    piercing: 'колющим',
    slashing: 'рубящим',
  };
  const condNameRu = (slug: string): string =>
    String((globalThis as Any).game?.pf2e?.ConditionManager?.getCondition?.(slug)?.name ?? slug);
  const tier = spec.tiers?.[outcome];
  const condLabel = (c: ActivationConditionEffect): string => {
    const name = condNameRu(c.slug);
    const val = c.value ? ` ${c.value}` : '';
    const dur = c.duration
      ? c.duration.unit === 'minutes'
        ? ` (${c.duration.value} мин.)`
        : c.duration.unit === 'rounds'
          ? c.duration.expiry === 'turn-end'
            ? ' (до конца след. хода)'
            : ` (${c.duration.value} р.)`
          : c.duration.unit === 'hours'
            ? ` (${c.duration.value} ч.)`
            : ''
      : '';
    const st = c.stacking ? ` [+${c.stacking.increment} до ${c.stacking.max}]` : '';
    return `${name}${val}${dur}${st}`;
  };
  if (outcome === 'criticalSuccess' || outcome === 'success') {
    if (tier && !tier.unaffected) for (const c of tier.conditions) out.push(condLabel(c));
    return out;
  }
  if (spec.affliction) {
    out.push(`недуг «${spec.affliction.name}» (ст. ${outcome === 'criticalFailure' ? 2 : 1})`);
    return out;
  }
  for (const p of spec.persistent) {
    const f = outcome === 'criticalFailure' && spec.doublePersistentOnCritFail ? doubleFormula(p.formula) : p.formula;
    out.push(`продолж. урон ${f} ${DMG_TYPE_RU[p.damageType] ?? p.damageType}`);
  }
  const conds = tier ? tier.conditions : spec.conditions;
  for (const c of conds) out.push(condLabel(c));
  return out;
}

/**
 * Снимает эффекты, привязанные к продолжительному урону определённого типа (напр. «Ограничение зрения 20 фт»
 * от Спор Грибного лешего), если у актёра больше нет активного продолжительного урона этого типа.
 */
export async function cleanupOrphanPersistentEffects(actor: Any): Promise<string[]> {
  if (!actor) return [];
  const activeTypes = new Set<string>(
    (actor.itemTypes?.condition ?? [])
      .filter((c: Any) => c.slug === 'persistent-damage')
      .map((c: Any) => String(c.system?.persistent?.damageType ?? '')),
  );
  const toDelete: Any[] = (actor.itemTypes?.effect ?? []).filter((e: Any) => {
    const linked = e.flags?.lodge?.linkedPersistentType;
    return typeof linked === 'string' && linked && !activeTypes.has(linked);
  });
  if (!toDelete.length) return [];
  const names = toDelete.map((e) => String(e.name));
  await actor.deleteEmbeddedDocuments(
    'Item',
    toDelete.map((e) => String(e.id)),
  );
  return names;
}

/**
 * Находит ВСЕ эффекты удара существа:
 * - точечные эффекты `attackEffects.value` (при уроне > 0), например «Проклятие мудреца» Куробозу, яды, споры;
 * - пассивные способности критического попадания (по Note-правилам или тексту «scores a critical hit» / «критическое попадание»),
 *   например «Критическая драка» Куробозу (работает на крите даже при 0 урона).
 */
export function detectStrikeTriggeredEffects(
  attacker: Any,
  strikeItem: Any,
  targetId: string,
  opts: { critical?: boolean; damageApplied?: number } = {},
): TriggeredStrikeEffect[] {
  if (!attacker || attacker.type !== 'npc' || !strikeItem) return [];
  const damageApplied = opts.damageApplied ?? 1;
  const isCritical = Boolean(opts.critical);
  const rawEffects: unknown = strikeItem.system?.attackEffects?.value;
  const effectSlugs = Array.isArray(rawEffects) ? rawEffects : [];

  const result: TriggeredStrikeEffect[] = [];
  const seenActionIds = new Set<string>();
  const actions: Any[] = [...(attacker.itemTypes?.action ?? []), ...(attacker.itemTypes?.feat ?? [])];
  const consumables: Any[] = [...(attacker.itemTypes?.consumable ?? [])];

  if (damageApplied > 0) for (const rawSlug of effectSlugs) {
    if (typeof rawSlug !== 'string' || !rawSlug.trim()) continue;
    const effSlug = rawSlug.trim().toLowerCase();
    // Пропускаем чисто боевые захваты/сбивания — это не спасбросок недуга/яда
    if (['grab', 'knockdown', 'push', 'improved-grab', 'improved-knockdown', 'improved-push', 'swallow-whole', 'constrict', 'engulf'].includes(effSlug)) continue;

    const matchedAction = actions.find((a) => {
      const s = String(a.slug ?? '').toLowerCase();
      const n = normSlug(String(a.name ?? ''));
      return s === effSlug || n === effSlug || s.includes(effSlug) || effSlug.includes(s);
    });
    if (matchedAction) {
      const npcSave = parseNpcActionSaveOutcome(attacker, matchedAction);
      if (npcSave) {
        const aid = String(matchedAction.id);
        if (!seenActionIds.has(aid)) {
          seenActionIds.add(aid);
          result.push({
            name: npcSave.name,
            actionId: aid,
            sourceActorId: String(attacker.id),
            targetId,
            statistic: npcSave.statistic,
            dc: npcSave.dc,
            basic: npcSave.basic,
            triggerKind: 'damage',
            affliction: npcSave.affliction,
            npcSave,
          });
        }
        continue;
      }
    }

    const matchedConsumable = consumables.find((c) => String(c.slug ?? '').toLowerCase() === effSlug || normSlug(String(c.name ?? '')) === effSlug);
    if (matchedConsumable) {
      const desc = String(matchedConsumable.system?.description?.value ?? '');
      const traits: string[] = Array.isArray(matchedConsumable.system?.traits?.value) ? matchedConsumable.system.traits.value : [];
      const aff = parseAfflictionFromHtml(String(matchedConsumable.name), 'poison', [desc], traits, matchedConsumable.uuid ?? null);
      if (aff && aff.dc && aff.stages.length > 0) {
        result.push({
          name: aff.name,
          actionId: null,
          sourceActorId: String(attacker.id),
          targetId,
          statistic: aff.save,
          dc: aff.dc,
          basic: false,
          triggerKind: 'damage',
          affliction: aff,
          npcSave: null,
        });
        continue;
      }
    }

    // Фолбэк: яды/недуги, упомянутые только по слагу в attackEffects.value (напр. Дроу-боец).
    const G = globalThis as Any;
    const eqPack = G.game?.packs?.get?.('pf2e.equipment-srd');
    const eqIndex = eqPack?.index;
    if (eqIndex && eqPack?.getDocument) {
      let foundId: string | null = null;
      const entries = typeof eqIndex.values === 'function' ? eqIndex.values() : Array.isArray(eqIndex) ? eqIndex : [];
      for (const entry of entries as Iterable<Any>) {
        const s = String(entry?.slug ?? entry?.system?.slug ?? '').trim().toLowerCase();
        if (s === effSlug && entry?._id) {
          foundId = String(entry._id);
          break;
        }
      }
      if (foundId) {
        const doc = eqIndex.get?.(foundId) ?? null;
        if (doc) {
          const desc = String(doc.system?.description?.value ?? '');
          const traits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
          if (desc && (traits.includes('poison') || traits.includes('disease') || traits.includes('curse') || doc.system?.category === 'poison')) {
            const aff = parseAfflictionFromHtml(
              String(doc.name),
              traits.includes('disease') ? 'disease' : traits.includes('curse') ? 'curse' : 'poison',
              [desc],
              traits,
              doc.uuid ?? null,
            );
            if (aff && aff.dc && aff.stages.length > 0) {
              result.push({
                name: aff.name,
                actionId: null,
                sourceActorId: String(attacker.id),
                targetId,
                statistic: aff.save,
                dc: aff.dc,
                basic: false,
                triggerKind: 'damage',
                affliction: aff,
                npcSave: null,
              });
            }
          }
        }
      }
    }
  }

  // Пассивные способности критического попадания (напр. «Критическая драка» Куробозу и другие ~105 способностей бестиария).
  if (isCritical) {
    const strikeSlug = String(strikeItem.slug ?? normSlug(String(strikeItem.name ?? ''))).toLowerCase();
    const strikeTraits: string[] = Array.isArray(strikeItem.system?.traits?.value)
      ? strikeItem.system.traits.value.map((t: Any) => String(t).toLowerCase())
      : [];
    const isUnarmed = strikeTraits.includes('unarmed') || strikeSlug === 'fist' || strikeSlug === 'jaws' || strikeSlug === 'claw';
    const isRanged = strikeItem.isRanged === true || strikeItem.system?.weaponType?.value === 'ranged' || typeof strikeItem.system?.range?.increment === 'number';
    const isMelee = !isRanged;

    const selectorMatches = (rawSel: unknown): boolean => {
      const sels = Array.isArray(rawSel) ? rawSel.map(String) : typeof rawSel === 'string' ? [rawSel] : [];
      for (const s of sels) {
        const low = s.toLowerCase();
        if (low === 'all' || low === 'attack' || low === 'attack-roll' || low === 'strike-attack-roll') return true;
        if (isMelee && (low === 'melee-attack-roll' || low === 'melee-strike-attack-roll')) return true;
        if (isRanged && (low === 'ranged-attack-roll' || low === 'ranged-strike-attack-roll')) return true;
        if (isUnarmed && (low.includes('unarmed') || low === 'fist-attack')) return true;
        if (strikeSlug && (low === strikeSlug || low === `${strikeSlug}-attack` || low === `${strikeSlug}-damage`)) return true;
      }
      return false;
    };

    for (const act of actions) {
      const aid = String(act.id ?? '');
      if (!aid || seenActionIds.has(aid)) continue;
      const rules: Any[] = Array.isArray(act.system?.rules) ? act.system.rules : [];
      const hasCritNote = rules.some(
        (r) =>
          r?.key === 'Note' &&
          Array.isArray(r.outcome) &&
          r.outcome.includes('criticalSuccess') &&
          selectorMatches(r.selector),
      );
      const rawDesc = expandNpcLocalize(String(act.system?.description?.value ?? ''));
      const plainDesc = stripTags(rawDesc).toLowerCase();
      const hasCritText =
        /(?:scores?\s+a\s+critical\s+hit|critically\s+hits?|on\s+a\s+critical\s+hit|критическ\w*\s+попадани|при\s+критическ\w*\s+ударе)/.test(
          plainDesc,
        );
      let compatible = hasCritNote;
      if (!compatible && hasCritText) {
        const reqUnarmed = /\bunarmed\b|безоружн/.test(plainDesc);
        const reqRanged = /\branged\s+(?:strike|attack)|дальн\w*\s+(?:атак|удар)/.test(plainDesc);
        const reqMelee = /\bmelee\s+(?:strike|attack)|ближн\w*\s+(?:атак|удар)/.test(plainDesc);
        if (reqUnarmed && !isUnarmed) compatible = false;
        else if (reqRanged && !isRanged) compatible = false;
        else if (reqMelee && !isMelee) compatible = false;
        else if (strikeSlug && !reqUnarmed && !reqRanged && !reqMelee) {
          // Если конкретное оружие названо — проверяем совпадение; иначе считаем совместимым с любым ударом.
          const anyWeaponCue = /\b(?:with\s+(?:a|an|its)\s+([a-z\s-]+?)(?:\s+strike|\s+attack|[,.]))/.exec(plainDesc);
          if (anyWeaponCue?.[1]) {
            const wName = anyWeaponCue[1].trim();
            const strikeNameLow = String(strikeItem.name ?? '').toLowerCase();
            compatible = wName === 'strike' || wName === 'attack' || strikeSlug.includes(wName) || strikeNameLow.includes(wName);
          } else {
            compatible = true;
          }
        } else {
          compatible = true;
        }
      }
      if (!compatible) continue;
      const npcSave = parseNpcActionSaveOutcome(attacker, act);
      if (!npcSave) continue;
      seenActionIds.add(aid);
      result.push({
        name: npcSave.name,
        actionId: aid,
        sourceActorId: String(attacker.id),
        targetId,
        statistic: npcSave.statistic,
        dc: npcSave.dc,
        basic: npcSave.basic,
        triggerKind: 'critical',
        affliction: npcSave.affliction,
        npcSave,
      });
    }
  }

  return result;
}

/**
 * Находит пассивные критические способности существа БЕЗ спасброска (напр. Ужасный огонёк «Wearying Touch» → Истощён 1,
 * Исполинский шанригол «Shred Flesh» → 2d6 кровотечение + Ослаблен 1, Грик «Unbalancing Blow» → Врасплох).
 * Строго отсеивает защитные/ответные способности («when the creature takes a critical hit», «against the ...», «is critically hit»)
 * и активные действия («makes a Strike», «Requirement ... Effect ...»).
 */
export function detectAutoCriticalStrikeEffects(
  attacker: Any,
  strikeItem: Any,
  opts: { critical?: boolean; damageApplied?: number } = {},
): AutoCriticalStrikeEffect[] {
  if (!opts.critical || !attacker || attacker.type !== 'npc' || !strikeItem) return [];
  const damageApplied = opts.damageApplied ?? 1;
  const actions: Any[] = [...(attacker.itemTypes?.action ?? []), ...(attacker.itemTypes?.feat ?? [])];
  const strikeSlug = String(strikeItem.slug ?? normSlug(String(strikeItem.name ?? ''))).toLowerCase();
  const strikeNameLow = String(strikeItem.name ?? '').toLowerCase();
  const strikeTraits: string[] = Array.isArray(strikeItem.system?.traits?.value)
    ? strikeItem.system.traits.value.map((t: Any) => String(t).toLowerCase())
    : [];
  const isUnarmed = strikeTraits.includes('unarmed') || strikeSlug === 'fist' || strikeSlug === 'jaws' || strikeSlug === 'claw';
  const isRanged = strikeItem.isRanged === true || strikeItem.system?.weaponType?.value === 'ranged' || typeof strikeItem.system?.range?.increment === 'number';
  const isMelee = !isRanged;

  const selectorMatches = (rawSel: unknown): boolean => {
    const sels = Array.isArray(rawSel) ? rawSel.map(String) : typeof rawSel === 'string' ? [rawSel] : [];
    for (const s of sels) {
      const low = s.toLowerCase();
      if (low === 'all' || low === 'attack' || low === 'attack-roll' || low === 'strike-attack-roll') return true;
      if (isMelee && (low === 'melee-attack-roll' || low === 'melee-strike-attack-roll')) return true;
      if (isRanged && (low === 'ranged-attack-roll' || low === 'ranged-strike-attack-roll')) return true;
      if (isUnarmed && (low.includes('unarmed') || low === 'fist-attack')) return true;
      if (strikeSlug && (low === strikeSlug || low === `${strikeSlug}-attack` || low === `${strikeSlug}-damage`)) return true;
    }
    return false;
  };

  const out: AutoCriticalStrikeEffect[] = [];
  for (const act of actions) {
    const aid = String(act.id ?? '');
    if (!aid) continue;
    // Только пассивные способности (без стоимости действий / реакции / свободного действия).
    const actionType = String(act.system?.actionType?.value ?? 'passive').toLowerCase();
    if (actionType && actionType !== 'passive') continue;
    const rawDesc = expandNpcLocalize(String(act.system?.description?.value ?? ''));
    if (!rawDesc.trim()) continue;
    const plain = stripTags(rawDesc);
    const plainLow = plain.toLowerCase();

    // Пропускаем способности со спасброском — они идут через trigger со спасброском.
    if (/@Check\[|(?:fortitude|reflex|will)\s+(?:save|saving\s+throw)|спасброск\w*\s+(?:стойкост|рефлекс|вол)/i.test(rawDesc)) continue;
    // Пропускаем активные способности с «Requirement ... Effect ...» или «makes a melee Strike».
    if (/(?:^\s*requirements?\b|\brequirements?\b[^.]{0,120}\beffect\b|\bэффект\b[^.]{0,20}\b(?:требовани)|makes?\s+(?:a|an|up\s+to\s+\w+)\s+(?:melee|ranged)?\s*strikes?\b|совершает\s+(?:удар|атак))/i.test(plain)) continue;
    // Пропускаем защитные/ответные способности (когда бьют САМОГО монстра!).
    if (/(?:takes?\s+a\s+critical\s+hit|is\s+(?:critically\s+hit|hit\s+by\s+a\s+critical)|scores?\s+a\s+critical\s+hit\s+against|a\s+critical\s+hit\s+jostles|получает\s+критическ|если\s+по\s+нему\s+соверш|при\s+получении\s+критическ)/i.test(plainLow)) continue;
    // Пропускаем критическую специализацию (её уже отдельно обрабатывает система оружия) и реакции.
    if (/\bcritical\s+specialization\b|критическ\w*\s+специализац/i.test(plainLow)) continue;

    const rules: Any[] = Array.isArray(act.system?.rules) ? act.system.rules : [];
    const hasCritNote = rules.some(
      (r) => r?.key === 'Note' && Array.isArray(r.outcome) && r.outcome.includes('criticalSuccess') && selectorMatches(r.selector),
    );
    const hasCritText =
      /(?:critically\s+hits?|scores?\s+a\s+critical\s+hit|on\s+a\s+critical\s+hit|is\s+a\s+critical\s+hit|критическ\w*\s+попадани|при\s+критическ\w*\s+ударе)/i.test(plainLow);
    if (!hasCritNote && !hasCritText) continue;

    // Проверка совместимости типа удара.
    let compatible = hasCritNote;
    if (!compatible) {
      const reqUnarmed = /\bunarmed\b|безоружн/.test(plainLow);
      const reqRanged = /\branged\s+(?:strike|attack)|дальн\w*\s+(?:атак|удар)/.test(plainLow);
      const reqMelee = /\bmelee\s+(?:strike|attack)|ближн\w*\s+(?:атак|удар)/.test(plainLow);
      if (reqUnarmed && !isUnarmed) compatible = false;
      else if (reqRanged && !isRanged) compatible = false;
      else if (reqMelee && !isMelee) compatible = false;
      else {
        const anyWeaponCue = /\b(?:with\s+(?:a|an|its)\s+|by\s+the\s+[a-z\s'-]+?'s\s+)([a-z\s-]+?)(?:\s+strike|\s+attack|[,.])/i.exec(plainLow);
        if (anyWeaponCue?.[1]) {
          const wName = anyWeaponCue[1].trim();
          compatible =
            wName === 'strike' ||
            wName === 'attack' ||
            wName === 'critical' ||
            Boolean(strikeSlug && wName.includes(strikeSlug)) ||
            Boolean(strikeSlug && strikeSlug.includes(wName)) ||
            Boolean(strikeNameLow && strikeNameLow.includes(wName));
        } else {
          compatible = true;
        }
      }
    }
    if (!compatible) continue;

    const requiresDamage = /(?:deals?\s+(?:any\s+)?damage|takes?\s+(?:any\s+)?damage|наносит\s+урон|получает\s+урон)/i.test(plainLow);
    if (requiresDamage && damageApplied <= 0) continue;

    const conditions = extractConditionsFromHtml(rawDesc);
    const persistent: NpcPersistentSpec[] = [];
    for (const p of persistentRolls(rawDesc)) {
      const damageType = p.types[0] ?? 'bleed';
      if (!p.formula) continue;
      if (persistent.some((x) => x.damageType === damageType && x.formula === p.formula)) continue;
      persistent.push({ formula: p.formula, damageType, dc: 15 });
    }
    if (!conditions.length && !persistent.length) continue;

    out.push({
      name: String(act.name ?? 'Критическая способность'),
      actionId: aid,
      actionSlug: String(act.slug ?? act.system?.slug ?? normSlug(String(act.name ?? ''))),
      requiresDamage,
      conditions,
      persistent,
    });
  }
  return out;
}

/**
 * Находит посмертные способности существа (срабатывают при падении ОЗ с >0 до 0).
 * Универсальный детектор: «Зелёный взрыв» Грибного лешего, «Предсмертный взрыв» Стервятника-сердцееда и любые аналоги.
 */
export function detectDeathAbilities(actor: Any): DeathAbilitySpec[] {
  if (!actor || actor.type !== 'npc') return [];
  const actions: Any[] = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  const found: DeathAbilitySpec[] = [];

  for (const act of actions) {
    const desc = String(act.system?.description?.value ?? '');
    if (!desc.trim()) continue;
    const plain = stripTags(desc);
    const nameLower = String(act.name ?? '').toLowerCase();
    const isDeathTrigger =
      /(?:when\s+[^.]{0,60}\bdies\b|when\s+[^.]{0,60}reduced\s+to\s+0\s+(?:hit\s+points|hp)|upon\s+(?:its\s+)?death|if\s+[^.]{0,60}is\s+killed|death\s+throes|final\s+spite|verdant\s+burst|blightburst)/i.test(
        `${nameLower} ${plain}`,
      ) ||
      /(?:когда\s+[^.]{0,60}(?:умирает|погибает|гибнет|убит|снижаются\s+до\s+0|падает\s+до\s+0)|после\s+(?:смерти|гибели)|предсмертн|зелёный\s+взрыв|зеленый\s+взрыв)/i.test(
        `${nameLower} ${plain}`,
      );
    if (!isDeathTrigger) continue;

    // Шаблон области
    let shape: DeathAbilitySpec['shape'] = null;
    let distance: number | null = null;
    const tmpl = /@Template\[([^|\]]+)\|([^\]]*)\]/i.exec(desc);
    if (tmpl) {
      const sh = tmpl[1]!.trim().toLowerCase();
      if (sh === 'emanation' || sh === 'burst' || sh === 'cone' || sh === 'line') shape = sh;
      const distM = /distance:(\d+)/i.exec(tmpl[2]!);
      if (distM) distance = Number(distM[1]);
    } else {
      const dm = /(\d+)[-\s]*(?:foot|фут|фт)\s*(?:emanation|burst|эманаци|взрыв|радиус)/i.exec(plain);
      if (dm) {
        shape = 'emanation';
        distance = Number(dm[1]);
      }
    }

    // Лечение или урон
    let healFormula: string | null = null;
    let damageFormula: string | null = null;
    const damageTypes: string[] = [];
    for (const dm of desc.matchAll(/@Damage\[((?:[^\[\]]|\[[^\[\]]*\])+)\]/gi)) {
      const inner = dm[1]!.split('|')[0]!.trim();
      const cleanExpr = inner.replace(/\[[^\]]*\]/g, '').trim();
      if (/healing/i.test(inner)) {
        healFormula = cleanExpr || inner;
      } else if (!damageFormula) {
        damageFormula = inner;
        for (const tm of inner.matchAll(/\[([^\]]+)\]/g)) {
          for (const tok of tm[1]!.split(',')) {
            const clean = tok.trim().toLowerCase();
            if (clean && clean !== 'persistent' && clean !== 'splash' && clean !== 'precision' && !damageTypes.includes(clean)) {
              damageTypes.push(clean);
            }
          }
        }
      }
    }
    if (!healFormula && /(?:восстанавлива|леч|исцеля|restores|regains|heals)/i.test(plain)) {
      const rm = /\[\[\/r\s+(\d+d\d+(?:\s*[+-]\s*\d+)?)/i.exec(desc);
      if (rm?.[1]) healFormula = rm[1].replace(/\s+/g, '');
    }

    const save = parseSaveCheck(desc);

    // Фильтр существ (напр. только грибковым для «Зелёного взрыва»)
    let targetTrait: string | null = null;
    let targetTraitLabel: string | null = null;
    const traitM = /(?:each|to\s+all|всем)\s+@Trait\[([^\]]+)\]/i.exec(desc);
    if (traitM) {
      const tr = traitM[1]!.trim().toLowerCase();
      targetTrait = tr;
      targetTraitLabel = TRAIT_FILTER_LABELS[tr] ?? tr;
    } else if (/fungi\s+creature|грибковым\s+существам/i.test(plain)) {
      targetTrait = 'fungus';
      targetTraitLabel = 'грибковые';
    }

    const difficultTerrain = /difficult\s+terrain|сложной\s+местностью/i.test(plain);

    // Отбираем только реально значимые посмертные эффекты (область, лечение, урон или спасбросок)
    if (!shape && !healFormula && !damageFormula && !save) continue;

    found.push({
      id: String(act.id),
      name: String(act.name),
      description: desc,
      shape,
      distance,
      healFormula,
      damageFormula,
      damageTypes,
      save,
      targetTrait,
      targetTraitLabel,
      difficultTerrain,
    });
  }

  return found;
}
