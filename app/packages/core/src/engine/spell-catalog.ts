/**
 * Курируемый реестр и универсальный резолвер механик для всех 1 863 не-ритуальных заклинаний (v0.5.4).
 *
 * Собирает единый `ResolvedSpellMechanics` для любого заклинания:
 *  - курируемые записи для типовых семейств (позитивная настройка, экологическая стойкость,
 *    атаки с особыми критами и вторичными спасбросками, вампирские TempHP от урона,
 *    недуги со стадиями, призванные щиты, мульти-облики, повторяющиеся тики, Incarnate,
 *    синтетические эффекты без готовой записи в pf2e.spell-effects и редкие исключения);
 *  - автоматическое извлечение строительных блоков для всех остальных заклинаний базы;
 *  - честный статус каждого из 1 863 заклинаний: 'framework' | 'narrative' | 'exception'.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import spellMechanicsDataRaw from './spell-mechanics-data.json' with { type: 'json' };
import { detectSpellCounteract } from './counteract.ts';
import { detectExpandingAuraSpell, spellAreaKind } from './spell-areas.ts';
import {
  extractConditionsFromHtml,
  extractTierEffectUuids,
  type ActivationConditionEffect,
  type SaveOutcomeKey,
} from './activations.ts';
import { hasAfflictionStages, parseSpellSaveOutcomes, type SpellSavePersistentSpec } from './spell-save-outcomes.ts';
import {
  resolveRankDiceFormula,
  type ResolvedSpellMechanics,
  type SecondarySaveSpec,
  type SpellAuditStatus,
  type SpellCastChannel,
  type SpellChoiceSpec,
  type SpellConjuredShieldSpec,
  type SpellEffectDurationSpec,
  type SpellIncarnateSpec,
  type SpellOutcomeTier,
  type SpellRecurringTemplate,
  type SpellTabletopHint,
  type SpellTempHpFromDamageSpec,
  type SpellTempHpSpec,
  type SyntheticSpellEffectSpec,
} from './spell-mechanics.ts';
import { spellSummonInfo } from './summons.ts';
import { fromUuidSync } from '../foundry/runtime.ts';
import { persistentRolls, withRank } from '@lodge/data';

type Any = any;

const EFFECT_LINK_RE = /@UUID\[(Compendium\.[\w-]+\.[\w-]*effects[\w-]*\.Item\.[^\]]+)\](?:\{([^}]*)\})?/gi;

const plainText = (html: string): string =>
  String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// --- Курируемые семейства и особые правила (без точечных заплаток в исполнителе!) --------------

/** Редкие по-настоящему штучные/уникальные заклинания, которые не ложатся в общие шаблоны (БЕЗ групп >= 5!). */
export const CURATED_EXCEPTION_SPELLS: Record<
  string,
  { reason: string }
> = {
  avatar: {
    reason: 'Более 30 уникальных божественных боевых форм с разными скоростями, оружием и способностями (по списку всех божеств Голариона).',
  },
  miracle: {
    reason: 'Чудо 10-го ранга — просьба к божеству, повторяющая любое сакральное/любое заклинание до 9-го ранга либо уникальный сюжетный эффект.',
  },
  manifestation: {
    reason: 'Проявление 10-го ранга — произвольное копирование заклинаний до 9-го ранга или масштабный сюжетный эффект.',
  },
  'alter-reality': {
    reason: 'Оккультный 10-й ранг «Изменение реальности» — копирует любое заклинание или меняет ситуацию по усмотрению Ведущего.',
  },
  'primal-phenomenon': {
    reason: 'Первобытный 10-й ранг — произвольный масштабный природный или магический эффект на усмотрение Ведущего.',
  },
  'freeze-time': {
    reason: '«Заморозка времени» (10-й ранг) выдаёт 3 свободных хода только заклинателю с запретом воздействовать на других — требует особого режима трекера инициативы.',
  },
  'fabricated-truth': {
    reason: 'Выбирается произвольное утверждение-факт, в которое цели безоговорочно верят — проверка зависит от абсурдности формулировки на усмотрение Ведущего.',
  },
  gate: {
    reason: 'Межпланарные врата: постоянный портал на другой план с вызовом существа по имени или случайным исходом — пространственно-сюжетная механика.',
  },
  contingency: {
    reason: '«Сопряжённость» привязывает другое заклинание к словесному условию-триггеру с отложенным срабатыванием в будущих сценах.',
  },
  'chromatic-ray': {
    reason: 'Случайный бросок d4 определяет один из 4 совершенно разных лучей (разные типы урона, состояния и вторичный спасбросок).',
  },
  'rainbow-fumarole': {
    reason: 'Таблица 1d8 случайных разноцветных гейзеров, каждый со своим уроном, состоянием и дополнительным эффектом (телепорт, тошнота, окаменение и др.).',
  },
  'prismatic-wall': {
    reason: 'Стена из 7 цветных слоёв, у каждого из которых свой спасбросок, состояние, урон и особое условие снятия конкретным заклинанием.',
  },
  'prismatic-sphere': {
    reason: 'Сфера из 7 цветных слоёв (аналог «Призматической стены», но купол 10 фт с тем же многослойным прохождением).',
  },
  possession: {
    reason: 'Полноценное вселение в чужое тело: разделение ментальных/физических характеристик и передача действий между двумя листами.',
  },
  'temporary-possession': {
    reason: 'Перенос сознания заклинателя в тело другой цели с временным переключением контроля листа между двумя существами.',
  },
  'fatal-aria': {
    reason: 'Убийство или сильный урон по порогам уровня цели и текущих ОЗ (16 и ниже — мгновенная смерть, 17 — 50 урона, 18+ — зависит от ОЗ).',
  },
  'duplicate-foe': {
    reason: 'Создаёт временного двойника конкретного выбранного врага в бою с копированием его характеристик (кроме заклинаний).',
  },
  replicate: {
    reason: 'Создаёт иллюзорного двойника существующего существа или предмета по образцу с особыми правилами опознания.',
  },
  'wish-market': {
    reason: 'Фокусная сделка с призрачными торговцами: случайная таблица 1d4 штрафов к парам навыков и ежераундовый торг за подавление штрафа.',
  },
  'invoke-the-harrow': {
    reason: 'Особая колода карт харро (6 мастей и случайный вытяг), определяющая бонус, штраф или дополнительный эффект при сотворении.',
  },
};

/** Заклинания с разным действием на живых и на нежить/исцеление пустотой. */
const DUAL_LIVING_UNDEAD = new Set(['heal', 'harm', 'positive-attunement']);

/** Заклинания, наносящие половину урона при обычном провале атаки. */
const HALF_ON_FAILURE_ATTACKS = new Set(['pierce-the-sky']);

/** Вампирские и поглощающие заклинания: заклинатель получает временные ОЗ от нанесённого урона. */
const VAMPIRIC_TEMP_HP_SPELLS: Record<string, SpellTempHpFromDamageSpec> = {
  'vampiric-feast': { ratio: 0.5, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'vampiric-exsanguination': { ratio: 0.5, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'vampiric-maiden': { ratio: 1, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'vampiric-revelry': { ratio: 0.5, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'drain-life': { ratio: 1, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'soul-siphon': { ratio: 1, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'blood-feast': { ratio: 0.5, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
  'call-the-blood': { ratio: 0.5, duration: { value: 1, unit: 'minutes' }, livingOnly: true },
};

/** Вторичные спасброски после успешной атаки заклинанием. */
const ATTACK_SECONDARY_SAVES: Record<string, SecondarySaveSpec> = {
  disintegrate: { statistic: 'fortitude', basic: true, upgradeOnCritHit: true, label: 'Стойкость (Распад)' },
  'deitys-strike': { statistic: 'fortitude', basic: false, label: 'Стойкость' },
  'exploding-earth': { statistic: 'reflex', basic: false, label: 'Рефлекс' },
  'pulverizing-wake': { statistic: 'fortitude', basic: false, label: 'Стойкость' },
  'ray-of-corruption': { statistic: 'fortitude', basic: false, label: 'Стойкость' },
};

/** Прямые временные ОЗ (для заклинаний без TempHP-правила в pf2e.spell-effects). */
const DIRECT_TEMP_HP_SPELLS: Record<string, SpellTempHpSpec> = {
  metamorphosis: { formula: '40', duration: { value: 1, unit: 'minutes' }, target: 'self' },
  'amalgamizing-leap': { formula: '20', duration: { value: 1, unit: 'rounds', expiry: 'turn-end' }, target: 'self' },
  'patrons-protector': { formula: '20', duration: { value: 1, unit: 'minutes' }, target: 'self' },
  'the-everfull-moon': { formula: '20 * (1 + floor((rank - baseRank) / 2))', duration: { value: 1, unit: 'minutes' }, target: 'self' },
};

/** Призванные заклинанием щиты (обобщает bone-shield, shielded-arm и аналоги). */
const CONJURED_SHIELD_SPELLS: Record<string, SpellConjuredShieldSpec> = {
  'bone-shield': { hardnessBase: 3, hardnessStep: 3, stepInterval: 2, hpBase: 1, hpStep: 0, freeHand: false, autoRaise: true },
  'shielded-arm': { hardnessBase: 4, hardnessStep: 4, stepInterval: 2, hpBase: 15, hpStep: 15, freeHand: true, autoRaise: false },
};

/** Выборы перед сотворением (заменяет хардкод environmental-endurance). */
const CURATED_CHOICES: Record<string, SpellChoiceSpec[]> = {
  'environmental-endurance': [
    {
      id: 'temp-protection',
      prompt: 'Выберите защиту от температуры (2-й ранг):',
      maxRank: 2,
      options: [
        {
          id: 'cold',
          label: 'Защита от сильного холода',
          short: 'сильный холод',
          syntheticEffect: {
            name: 'Экологическая стойкость (сильный холод)',
            rules: [],
            extraHtml: '<p><strong>Защита:</strong> сильный холод (не защищает от экстремального; до следующей ежедневной подготовки).</p>',
            duration: { value: -1, unit: 'unlimited', untilDailyPrep: true },
          },
        },
        {
          id: 'heat',
          label: 'Защита от сильной жары',
          short: 'сильная жара',
          syntheticEffect: {
            name: 'Экологическая стойкость (сильная жара)',
            rules: [],
            extraHtml: '<p><strong>Защита:</strong> сильная жара (не защищает от экстремального; до следующей ежедневной подготовки).</p>',
            duration: { value: -1, unit: 'unlimited', untilDailyPrep: true },
          },
        },
      ],
    },
  ],
};

/** Синтетические эффекты для заклинаний без готового эффекта в pf2e.spell-effects. */
const CURATED_SYNTHETIC_EFFECTS: Record<string, SyntheticSpellEffectSpec> = {
  'environmental-endurance': {
    rules: [],
    duration: { value: -1, unit: 'unlimited', untilDailyPrep: true },
    rankAdjust: (rank) =>
      rank >= 5
        ? {
            name: 'Экологическая стойкость (сильный и экстремальный холод и жара)',
            extraHtml: '<p><strong>Защита:</strong> сильный и экстремальный холод и жара (до следующей ежедневной подготовки).</p>',
          }
        : rank >= 3
          ? {
              name: 'Экологическая стойкость (сильный холод и жара)',
              extraHtml: '<p><strong>Защита:</strong> сильный холод и сильная жара (до следующей ежедневной подготовки).</p>',
            }
          : {},
  },
  'choking-fog': {
    rules: [],
    conditions: [{ slug: 'concealed' }],
    extraHtml: '<p>Существа в тумане скрыты; дышащие существа должны задержать дыхание.</p>',
  },
  'gloom-mantle': {
    rules: [],
    conditions: [{ slug: 'concealed' }],
    extraHtml: '<p>Скрытность от теней (нельзя использовать для Спрятаться/Красться; спадает на ярком свету).</p>',
  },
  mist: {
    rules: [],
    conditions: [{ slug: 'concealed' }],
    extraHtml: '<p>Туман 20 фт: все существа внутри скрыты (и внешние скрыты для тех, кто внутри).</p>',
  },
  'obscuring-mist': {
    rules: [],
    conditions: [{ slug: 'concealed' }],
    extraHtml: '<p>Туман 20 фт: все существа внутри скрыты.</p>',
  },
  'personal-blizzard': {
    rules: [],
    conditions: [{ slug: 'concealed' }],
  },
  'feet-to-fins': {
    rules: [{ key: 'BaseSpeed', selector: 'swim', value: 20 }],
    extraHtml: '<p>Вы получаете скорость плавания 20 фт.</p>',
  },
  'elemental-sense': {
    rules: [{ key: 'Sense', selector: 'darkvision', acuity: 'precise' }],
    extraHtml: '<p>Стихийное чувство на время длительности заклинания.</p>',
  },
  stonesense: {
    rules: [{ key: 'Sense', selector: 'tremorsense', acuity: 'imprecise', range: 30 }],
    extraHtml: '<p>Виброчувствительность 30 фт (неточная) сквозь камень.</p>',
  },
  'shared-invisibility': {
    rules: [],
    conditions: [{ slug: 'invisible' }],
  },
  'searing-rain': {
    rules: [],
    conditions: [{ slug: 'concealed' }],
  },
  'waterproof': {
    rules: [{ key: 'Resistance', type: 'water', value: 5 }],
  },
};

/** Курируемые повторяющиеся срабатывания (включая «Позитивную настройку» без хардкода в движке!). */
const CURATED_RECURRING: Record<string, SpellRecurringTemplate[]> = {
  'positive-attunement': [
    {
      trigger: 'caster-turn-end',
      action: 'healing',
      formula: '(1 + floor((rank - 1) / 3))d8',
      damageType: 'vitality',
      targetMode: 'targets',
      durationRounds: 10,
      mode: 'mandatory',
      note: 'Поддержание: лечение жизненностью в конце каждого хода заклинателя (до 1 мин.)',
    },
  ],
  'flaming-sphere': [
    { trigger: 'on-sustain', action: 'save', formula: '(rank + 1)d6', damageType: 'fire', save: { statistic: 'reflex', basic: true }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  'floating-flame': [
    { trigger: 'on-sustain', action: 'save', formula: '(rank + 1)d6', damageType: 'fire', save: { statistic: 'reflex', basic: true }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  'aqueous-orb': [
    { trigger: 'on-sustain', action: 'save', save: { statistic: 'reflex', basic: false }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  'flame-vortex': [
    { trigger: 'on-sustain', action: 'save', formula: '(rank + 1)d6', damageType: 'fire', save: { statistic: 'reflex', basic: true }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  'cinder-swarm': [
    { trigger: 'on-sustain', action: 'save', formula: '5d6', damageType: 'fire', save: { statistic: 'reflex', basic: true }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  'garden-of-healing': [
    { trigger: 'on-sustain', action: 'healing', formula: 'rank d4', damageType: 'vitality', targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],

  regenerate: [
    { trigger: 'target-turn-start', action: 'healing', formula: '15', damageType: 'vitality', targetMode: 'targets', durationRounds: 10, mode: 'optional' },
  ],
  'ember-doppelgänger': [
    { trigger: 'on-sustain', action: 'save', formula: '(rank + 1)d6', damageType: 'fire', save: { statistic: 'reflex', basic: true }, targetMode: 'area', durationRounds: 10, mode: 'mandatory' },
  ],
  agitate: [
    { trigger: 'target-turn-end', action: 'reminder', formula: '(rank * 2)d8', damageType: 'mental', targetMode: 'targets', durationRounds: 10, mode: 'optional' },
  ],
  'wall-of-fire': [
    { trigger: 'target-turn-start', action: 'damage', formula: 'rank d6', damageType: 'fire', targetMode: 'area', durationRounds: 10, mode: 'optional' },
  ],
};

// --- Вспомогательные функции извлечения механик из данных заклинания --------------------------

function parseSpellDurationSpec(durationObj: Any): SpellEffectDurationSpec | null {
  if (!durationObj) return null;
  const sustained = Boolean(durationObj.sustained);
  const raw = String(durationObj.value ?? '').trim().toLowerCase();
  if (!raw && !sustained) return null;
  if (/next\s+daily\s+preparations?|следующей\s+ежедневной\s+подготовк/.test(raw)) {
    return { value: -1, unit: 'unlimited', sustained, untilDailyPrep: true };
  }
  const m = /^(\d+)\s*(round|minute|hour|day|раунд|мин|час|дн|сут)/i.exec(raw);
  if (m) {
    const val = Math.max(1, Number(m[1]));
    const u = m[2]!.toLowerCase();
    const unit =
      u.startsWith('round') || u.startsWith('раунд')
        ? 'rounds'
        : u.startsWith('min') || u.startsWith('мин')
          ? 'minutes'
          : u.startsWith('hour') || u.startsWith('час')
            ? 'hours'
            : 'days';
    return { value: val, unit, expiry: 'turn-start', sustained };
  }
  if (/encounter|бой|бою/.test(raw)) return { value: 1, unit: 'encounter', sustained };
  if (sustained) return { value: 1, unit: 'minutes', expiry: 'turn-start', sustained: true };
  return { value: -1, unit: 'unlimited', sustained: false };
}

function parseAttackOutcomesFromSpell(
  spell: Any,
  castRank: number,
  baseRank: number,
  slug: string,
): Partial<Record<SaveOutcomeKey, SpellOutcomeTier>> {
  const fullHtml = withRank(String(spell?.system?.description?.value ?? ''), castRank, baseRank);
  const html = fullHtml.split(/<strong>\s*(?:Heightened|Усиление)/i)[0]!;

  const plain = plainText(html);
  const outcomes: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>> = {};

  // Разбираем 4 ступени если они есть в тексте атаки.
  const spec = parseSpellSaveOutcomes(spell, castRank);
  for (const key of ['criticalSuccess', 'success', 'failure', 'criticalFailure'] as const) {
    // Без заголовков степеней разбор спасброска трактует вступление как провал.
    // Для атаки это означало кровотечение даже при промахе.
    const t = /<strong>\s*(?:Critical Success|Success|Критический успех|Успех)\s*<\/strong>/i.test(html) ? spec.outcomes[key] : undefined;
    if (t && (t.conditions.length || t.effectUuids.length || t.persistent.length)) {
      outcomes[key] = {
        conditions: [...t.conditions],
        effectUuids: [...t.effectUuids],
        persistent: [...t.persistent],
      };
    }
  }

  // Явные блоки «Critical Success» / «Success» в описании атак заклинанием (EN/RU),
  // включая текстовый продолжительный урон («1d4 persistent fire damage», «@Damage[...[bleed]]»).
  const extractPersistentAny = (frag: string): SpellSavePersistentSpec[] => {
    const list: SpellSavePersistentSpec[] = [];
    for (const p of persistentRolls(frag)) {
      const dt = p.types[0] ?? 'untyped';
      if (!list.some((x) => x.damageType === dt)) list.push({ formula: p.formula, damageType: dt });
    }
    const bleedTagRe = /@Damage\[([^\[\]]+)\[(?:persistent,)?\s*(bleed|fire|cold|acid|electricity|poison|mental|force|spirit|vitality|void|sonic)[^\]]*\]\]/gi;
    for (const m of frag.matchAll(bleedTagRe)) {
      const formula = m[1]!.replace(/^\(|\)$/g, '').trim();
      const dt = m[2]!.toLowerCase();
      if (formula && !list.some((x) => x.damageType === dt)) list.push({ formula, damageType: dt });
    }
    const prosePersRe = /(\d+d\d+|\d+)\s+(?:persistent\s+)?(bleed|fire|cold|acid|electricity|poison|mental|force|spirit|vitality|void|sonic)\s+damage/gi;
    for (const m of frag.matchAll(prosePersRe)) {
      const full = m[0].toLowerCase();
      const dt = m[2]!.toLowerCase();
      if (!full.includes('persistent') && dt !== 'bleed') continue;
      if (!list.some((x) => x.damageType === dt)) list.push({ formula: m[1]!, damageType: dt });
    }
    return list;
  };

  const critSectionMatch = /<strong>\s*(?:Critical Success|Критический успех)\s*<\/strong>([\s\S]*?)(?=<strong>\s*(?:Success|Failure|Critical Failure|Heightened|Успех|Провал|Критический провал|Усиление)|$)/i.exec(html);
  const succSectionMatch = /<strong>\s*(?:Success|Успех)\s*<\/strong>([\s\S]*?)(?=<strong>\s*(?:Failure|Critical Failure|Heightened|Провал|Критический провал|Усиление)|$)/i.exec(html);

  // Частые формулировки атаки: «On a critical hit, ...» / «при критическом попадании ...»
  const critBlockMatch =
    critSectionMatch ??
    /(?:on a critical (?:hit|success)|при критическом попадании)([^.<]*(?:<[^>]+>[^.<]*)*)/i.exec(html);
  const hitBlockMatch =
    succSectionMatch ??
    /(?:on a hit|при попадании|if it hits)([^.<]*(?:<[^>]+>[^.<]*)*)/i.exec(html);

  const ensure = (k: SaveOutcomeKey): SpellOutcomeTier => (outcomes[k] ??= {});

  // Продолжительный урон на крите (напр. ignition, needle-darts, slashing-gust, gouging-claw) или попадании.
  if (critBlockMatch) {
    const critHtml = critBlockMatch[1] ?? '';
    const critConds = extractConditionsFromHtml(critHtml);
    const critEffs = extractTierEffectUuids(critHtml);
    const critPers = extractPersistentAny(critHtml);
    const c = ensure('criticalSuccess');
    for (const cond of critConds) {
      if (!(c.conditions ??= []).some((x) => x.slug === cond.slug)) c.conditions.push(cond);
    }
    for (const u of critEffs) {
      if (!(c.effectUuids ??= []).includes(u)) c.effectUuids.push(u);
    }
    for (const p of critPers) {
      if (!(c.persistent ??= []).some((x) => x.damageType === p.damageType)) {
        c.persistent.push(p);
      }
    }
  }
  // Для масштабируемого продолж. урона (напр. ignition: «@Damage[(rank)d4[persistent,fire]]») обновляем формулу на текущем ранге.
  const scalingPers = persistentRolls(fullHtml);
  if (scalingPers.length && outcomes.criticalSuccess?.persistent?.length) {
    for (const sp of scalingPers) {
      const dt = sp.types[0] ?? 'untyped';
      const existing = outcomes.criticalSuccess.persistent.find((x) => x.damageType === dt);
      if (existing && /^\d+d\d+|\d+$/.test(sp.formula.trim())) existing.formula = sp.formula.trim();
    }
  }

  if (hitBlockMatch) {
    const hitHtml = hitBlockMatch[1] ?? '';
    const hitConds = extractConditionsFromHtml(hitHtml);
    const hitEffs = extractTierEffectUuids(hitHtml);
    const hitPers = extractPersistentAny(hitHtml);
    const s = ensure('success');
    for (const cond of hitConds) {
      if (!(s.conditions ??= []).some((x) => x.slug === cond.slug)) s.conditions.push(cond);
    }
    for (const u of hitEffs) {
      if (!(s.effectUuids ??= []).includes(u)) s.effectUuids.push(u);
    }
    for (const p of hitPers) {
      if (!(s.persistent ??= []).some((x) => x.damageType === p.damageType)) {
        s.persistent.push(p);
      }
    }
  }

  // Продолжительный урон из самого броска уже применяет система при нанесении урона.
  // В дополнениях к криту оставляем только то, чего в броске нет.
  const nativePersistent = new Set(Object.values(spell.system?.damage ?? {})
    .filter((d: Any) => d.category === 'persistent').map((d: Any) => d.type));
  for (const tier of Object.values(outcomes)) {
    if (tier.persistent) tier.persistent = tier.persistent.filter((p) => !nativePersistent.has(p.damageType));
  }
  const criticalOnly: Record<string, [string, string]> = {
    ignition: ['fire', castRank + 'd4'], 'needle-darts': ['bleed', String(castRank)],
    'slashing-gust': ['bleed', castRank + 'd4'], 'live-wire': ['electricity', Math.ceil(castRank / 2) + 'd4'],
    'splinter-volley': ['bleed', String(Math.floor(castRank / 2))],
  };
  if (criticalOnly[slug]) {
    const [damageType, formula] = criticalOnly[slug];
    ensure('criticalSuccess').persistent = [{ damageType, formula }];
    for (const key of ['success','failure','criticalFailure'] as const) delete ensure(key).persistent;
  }
  if (slug === 'horizon-thunder-sphere') {
    ensure('criticalSuccess').conditions = [{ slug: 'dazzled', duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } }];
  }
  if (slug === 'tangle-vine') {
    const duration = { value: castRank >= 4 ? 1 : castRank >= 2 ? 2 : 1, unit: castRank >= 4 ? 'minutes' as const : 'rounds' as const, expiry: 'turn-start' as const };
    ensure('criticalSuccess').conditions = [{ slug: 'immobilized', duration }];
    for (const key of ['success','criticalSuccess'] as const) {
      ensure(key).syntheticEffect = { duration, rules: [{ key: 'FlatModifier', selector: 'all-speeds', type: 'circumstance', value: -10 }] };
    }
  }

  // Половина урона при обычном провале.
  if (HALF_ON_FAILURE_ATTACKS.has(slug) || (!['horizon-thunder-sphere', 'soul-cutter'].includes(slug) && /half\s+(?:the\s+)?damage\s+on\s+a\s+failure|половину\s+урона\s+при\s+провале/i.test(plain))) {
    ensure('failure').damageMultiplier = 0.5;
  }

  // Множители урона по умолчанию для атаки.
  ensure('criticalSuccess').damageMultiplier = 2;
  ensure('success').damageMultiplier = 1;
  if (ensure('failure').damageMultiplier === undefined) ensure('failure').damageMultiplier = 0;
  ensure('criticalFailure').damageMultiplier = 0;

  // Вторичный спасбросок.
  const sec = ATTACK_SECONDARY_SAVES[slug];
  if (sec) {
    ensure('success').secondarySave = sec;
    ensure('criticalSuccess').secondarySave = sec;
  }

  // Вампирские TempHP от попадания.
  const vamp = VAMPIRIC_TEMP_HP_SPELLS[slug];
  if (vamp) {
    ensure('success').tempHpFromDamage = vamp;
    ensure('criticalSuccess').tempHpFromDamage = vamp;
  }

  return outcomes;
}

function buildTabletopHint(spell: Any, slug: string, enPlain: string, raisedBy: number): SpellTabletopHint | null {
  const traits: string[] = Array.isArray(spell?.system?.traits?.value) ? spell.system.traits.value : [];
  // «Such as a wall of force» — пример разрушаемой цели, а не указание поставить стену.
  const wallText = enPlain.replace(/\bsuch as (?:a |an |the )?wall of\b/gi, '');
  if (/^wall-of-/.test(slug) || /\bwall of\b|\bcreate a wall\b/i.test(wallText)) {
    const hpMatch = /\b(\d+)\s+(?:Hit Points|HP)\b/i.exec(enPlain);
    const hardMatch = /\bHardness\s+(\d+)\b/i.exec(enPlain);
    const parts: string[] = ['Стена ставится визуально на карту (линия зрения и движения не блокируются автоматически)'];
    if (hardMatch) parts.push(`Твёрдость ${hardMatch[1]}`);
    if (hpMatch) {
      const growth = /Heightened\s*\(\+([1-9]\d*)\)\s+The Hit Points of (?:each section of )?the wall increase by (\d+)/i.exec(enPlain);
      const extra = growth ? Math.floor(raisedBy / Number(growth[1])) * Number(growth[2]) : 0;
      parts.push('ОЗ ' + (Number(hpMatch[1]) + extra));
    }
    return { kind: 'wall', text: parts.join(' · ') };
  }
  if (traits.includes('teleportation')) {
    return { kind: 'teleport', text: 'Переместите фишку цели/заклинателя на столе в точку назначения вручную.' };
  }
  if (/\byou move (?:up to )?\d+ feet|\bcan only move up to \d+ feet/i.test(enPlain)) {
    const limit = /\bcan only move up to/i.test(enPlain);
    return { kind: 'movement', text: limit
      ? 'Отметьте точку крепления и проверьте предел удаления цели по результату спасброска.'
      : 'Переместите фишку заклинателя по описанию, учитывая высоту и ранг заклинания.' };
  }
  const pushMatch = /\b(?:push(?:ed|es)?|pull(?:ed|s)?|moved?|knock(?:ed|s)?\s+(?:back|away))\s+(?:up to\s+)?(\d+)\s*(?:feet|foot|ft)/i.exec(enPlain);
  if (pushMatch) {
    // Первое расстояние в тексте может относиться только к критическому исходу.
    const distances = new Set([...enPlain.matchAll(/\b(\d+)\s+(?:feet|foot|ft)\b/gi)].map((m) => m[1]));
    const detail = distances.size === 1 && !/\bup to\b/i.test(pushMatch[0])
      ? ' на ' + pushMatch[1] + ' фт'
      : ' на расстояние, указанное для этого исхода';
    return { kind: 'forced-movement', text: 'Если сработало принудительное перемещение, сдвиньте фишку' + detail + '.' };
  }
  if (traits.includes('light') || traits.includes('darkness')) {
    const radMatch = /\b(\d+)-foot\s+(?:radius|emanation|burst|bright light|darkness)\b/i.exec(enPlain);
    return {
      kind: 'light-darkness',
      text: radMatch
        ? `Зона света/тьмы (${radMatch[1]} фт): отметьте область шаблоном на карте, освещение учитывается за столом вручную.`
        : 'Зона света/тьмы: освещение учитывается за столом вручную.',
    };
  }
  if (/difficult terrain|hazardous terrain/i.test(enPlain)) {
    return { kind: 'terrain', text: 'Зона сложной/опасной местности: приложите шаблон на карту как ориентир.' };
  }
  return null;
}

function buildIncarnateSpec(spell: Any): SpellIncarnateSpec | null {
  const traits: string[] = Array.isArray(spell?.system?.traits?.value) ? spell.system.traits.value : [];
  if (!traits.includes('incarnate')) return null;
  const plain = plainText(String(spell?.system?.description?.value ?? ''));
  const hasArrive = /\bArrive\b|Прибытие/i.test(plain);
  const hasDepart = /\bDepart\b|Уход/i.test(plain);
  return {
    arrive: {
      label: hasArrive ? 'Прибытие' : 'Появление',
      note: 'Срабатывает сразу при сотворении заклинания (примените эффекты Прибытия по описанию).',
    },
    depart: {
      label: hasDepart ? 'Уход' : 'Исчезновение',
      note: 'Срабатывает в конце следующего хода заклинателя (или при досрочном завершении поддержания).',
    },
    durationRounds: 2,
  };
}

function extractAutoModifierSyntheticEffect(spell: Any, slug: string): SyntheticSpellEffectSpec | null {
  if (CURATED_SYNTHETIC_EFFECTS[slug]) return CURATED_SYNTHETIC_EFFECTS[slug]!;
  const enHtml = String(spell?.system?.description?.value ?? '');
  if (new RegExp(EFFECT_LINK_RE.source, 'i').test(enHtml)) return null;
  const plain = plainText(enHtml);
  const rules: Record<string, any>[] = [];
  const conditions: ActivationConditionEffect[] = [];

  // Сопротивления
  const resRe = /\bresistance\s+(\d+)\s+to\s+(acid|cold|electricity|fire|force|mental|poison|sonic|spirit|vitality|void|physical|slashing|piercing|bludgeoning|bleed)/gi;
  for (const m of plain.matchAll(resRe)) {
    rules.push({ key: 'Resistance', type: m[2]!.toLowerCase(), value: Number(m[1]) });
  }
  // Слабости
  const wkRe = /\bweakness\s+(\d+)\s+to\s+(acid|cold|electricity|fire|force|mental|poison|sonic|spirit|vitality|void|physical|slashing|piercing|bludgeoning|bleed)/gi;
  for (const m of plain.matchAll(wkRe)) {
    rules.push({ key: 'Weakness', type: m[2]!.toLowerCase(), value: Number(m[1]) });
  }
  // Скорости
  const spdMatch = /\bgains?\s+(?:a\s+)?(fly|swim|climb|burrow)\s+Speed\s+of\s+(\d+)\s*feet/i.exec(plain);
  if (spdMatch) {
    rules.push({ key: 'BaseSpeed', selector: spdMatch[1]!.toLowerCase(), value: Number(spdMatch[2]) });
  }
  // Общий бонус/штраф состояния или обстоятельства к атаке, КБ, спасброскам или проверкам.
  const modRe = /([+-]\d+)\s+(status|circumstance|item)\s+(bonus|penalty)\s+to\s+(AC|attack rolls?|saving throws?|Fortitude saves?|Reflex saves?|Will saves?|Perception checks?|Stealth checks?|all checks and DCs)/gi;
  for (const m of plain.matchAll(modRe)) {
    const rawVal = Math.abs(Number(m[1]));
    const isPen = m[3]!.toLowerCase() === 'penalty';
    const value = isPen ? -rawVal : rawVal;
    const type = m[2]!.toLowerCase();
    const target = m[4]!.toLowerCase();
    const selector =
      target === 'ac'
        ? 'ac'
        : target.startsWith('attack')
          ? 'attack-roll'
          : target.startsWith('saving')
            ? 'saving-throw'
            : target.startsWith('fortitude')
              ? 'fortitude'
              : target.startsWith('reflex')
                ? 'reflex'
                : target.startsWith('will')
                  ? 'will'
                  : target.startsWith('perception')
                    ? 'perception'
                    : target.startsWith('stealth')
                      ? 'stealth'
                      : 'all';
    rules.push({ key: 'FlatModifier', selector, value, type, label: String(spell?.name ?? slug) });
  }
  // Простая невидимость / скрытность
  if (/\b(?:becomes?|you become|target becomes?)\s+invisible\b/i.test(plain) && !conditions.some((c) => c.slug === 'invisible')) {
    conditions.push({ slug: 'invisible' });
  }
  if (/\b(?:all creatures (?:within|in) the (?:area|fog|mist|cloud) are|becomes?)\s+concealed\b/i.test(plain) && !conditions.some((c) => c.slug === 'concealed')) {
    conditions.push({ slug: 'concealed' });
  }

  if (!rules.length && !conditions.length) return null;
  const duration = parseSpellDurationSpec(spell?.system?.duration) ?? undefined;
  return { rules, ...(conditions.length ? { conditions } : {}), ...(duration ? { duration } : {}) };
}

export function rankedSpellFields(sys: Any, rank: number): Any {
  if (sys?.heightening?.type !== 'fixed') return sys;
  let fields = sys;
  for (const [level, changes] of Object.entries(sys.heightening.levels ?? {})) {
    if (Number(level) > rank || !changes) continue;
    fields = { ...fields, ...changes };
  }
  return fields;
}

function fixedMaxTargetsOf(spell: Any, slug: string): number | null {
  if (slug === 'slashing-gust' || slug === 'flurry-of-claws') return 2;
  if (slug === 'pierce-the-sky') return 3;
  if (spell?.system?.area?.type) return null;
  const targetText = String(spell?.system?.target?.value ?? '').trim().toLowerCase();
  if (!targetText || /all\s+creatures|any\s+number|plus\s+any|все\s+существ|всех\s+существ|любое\s+число/i.test(targetText)) return null;
  const upTo =
    /(?:up to|до)\s+(\d+)\s+(?:(?:different|willing|living|undead|разных|согласн\S*|жив\S*|нежив\S*)\s+)*(?:creatures?|targets?|enemies?|allies?|существ\S*|цел\S*|враг\S*|союзник\S*)/i.exec(
      targetText,
    );
  if (upTo) return Number(upTo[1]);
  const oneOrTwo = /^1\s+(?:or|или)\s+2\s+(?:(?:different|разных)\s+)?(?:creatures?|targets?|существ\S*|цел\S*)/i.exec(targetText);
  if (oneOrTwo) return 2;
  const explicit =
    /^(\d+)\s+(?:(?:different|willing|living|undead|разных|согласн\S*|жив\S*|нежив\S*)\s+)*(?:creatures?|targets?|существ\S*|цел\S*)/i.exec(
      targetText,
    );
  if (explicit && !/per action|за\s+(?:каждое\s+)?действ/i.test(targetText)) {
    const n = Number(explicit[1]);
    return n > 0 ? n : null;
  }
  return null;
}

function resolveAfflictionUuid(spell: Any): string | null {
  if (!hasAfflictionStages(spell)) return null;
  const uuid = String(spell?.uuid ?? spell?._stats?.compendiumSource ?? spell?.flags?.core?.sourceId ?? '');
  if (uuid.startsWith('Compendium.')) return uuid;
  return null;
}

type CompactSpellEntry = {
  ranks?: Record<string, { [K in keyof CompactSpellEntry]?: CompactSpellEntry[K] | null }>;
  sources?: Record<string, CompactSpellEntry>;
  st: SpellAuditStatus;
  ch: SpellCastChannel;
  br: number;
  sk: string;
  ex?: string;
  du?: boolean;
  inc?: boolean;
  sus?: boolean;
  mt?: number;
  hf?: boolean;
  eu?: string[];
  es?: 'all' | 'choose-one' | 'by-rank';
  ts?: ResolvedSpellMechanics['directEffects']['targetSide'];
  ak?: ResolvedSpellMechanics['directEffects']['areaKind'];
  as?: ResolvedSpellMechanics['directEffects']['areaSide'];
  se?: SyntheticSpellEffectSpec;
  thp?: SpellTempHpSpec;
  sh?: SpellConjuredShieldSpec;
  vthp?: SpellTempHpFromDamageSpec;
  aff?: string;
  ct?: boolean;
  sum?: string;
  ic?: SpellIncarnateSpec;
  th?: SpellTabletopHint;
  rec?: SpellRecurringTemplate[];
  ea?: ResolvedSpellMechanics['expandingAura'];
  cho?: SpellChoiceSpec[];
  ao?: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>>;
  so?: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>>;
};

const STATIC_CATALOG = (spellMechanicsDataRaw ?? {}) as Record<string, CompactSpellEntry>;

/** Берём данные исходной записи и изменения для фактического ранга. */
export function resolveSpellMechanics(spell: Any, castRank?: number | null, opts?: { skipStatic?: boolean; actions?: 1 | 2 | 3 | null; overlayId?: string | null }): ResolvedSpellMechanics {
  const sys = spell?.system ?? spell?._source?.system ?? {};
  const slug = String(spell?.slug ?? sys.slug ?? '').toLowerCase();
  const name = String(spell?.name ?? slug);
  const uuid = typeof (spell?.uuid ?? spell?._stats?.compendiumSource) === 'string'
    ? String(spell.uuid ?? spell._stats.compendiumSource)
    : null;
  const entry = !opts?.skipStatic && slug ? STATIC_CATALOG[slug] : undefined;
  if (entry) {
    const source = spell?._stats?.compendiumSource ?? spell?.sourceId ?? uuid;
    const base: CompactSpellEntry = (typeof source === "string" && entry.sources?.[source]) || entry;
    const baseRank = Math.max(1, Number(base.br ?? spell?.baseRank ?? sys.level?.value ?? 1) || 1);
    const rank = Math.max(baseRank, Math.min(10, Math.trunc(Number(castRank ?? spell?.rank ?? baseRank) || baseRank)));
    const delta = base.ranks?.[rank];
    const cached = delta ? { ...base } : base;
    if (delta) {
      for (const [key, value] of Object.entries(delta)) {
        if (value === null) Reflect.deleteProperty(cached, key);
        else Reflect.set(cached, key, value);
      }
    }
    const attackOutcomes = cached.ao ? structuredClone(cached.ao) : {};
    const variant = opts?.overlayId ? sys.overlays?.[opts.overlayId]?.system : null;
    const actions = opts?.actions ?? Number(variant?.time?.value);
    const halfOnFailure = slug === 'horizon-thunder-sphere' || slug === 'soul-cutter'
      ? actions === 3 || variant?.time?.value === '2 rounds' : Boolean(cached.hf);
    if (halfOnFailure) (attackOutcomes.failure ??= {}).damageMultiplier = 0.5;
    if (slug === 'ignition' && variant?.range?.value === 'touch' && attackOutcomes.criticalSuccess) {
      attackOutcomes.criticalSuccess.persistent = [{ formula: rank + 'd6', damageType: 'fire' }];
    }
    if (slug === 'soul-cutter' && (actions === 2 || actions === 3)) {
      for (const key of ['success','criticalSuccess','failure'] as const) {
        if (key === 'failure' && actions !== 3) continue;
        (attackOutcomes[key] ??= {}).conditions = [{ slug: 'enfeebled', value: 1, duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } }];
      }
    }
    if (slug === 'comet-charge' && variant) {
      const mode = variant?.damage?.[0]?.type;
      for (const key of ['success','criticalSuccess'] as const) {
        const tier = (attackOutcomes[key] ??= {});
        tier.persistent = [];
        tier.conditions = mode === 'electricity' ? [{ slug: 'dazzled', duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } }]
          : mode === 'piercing' ? [{ slug: 'clumsy', value: 1, duration: { value: 1, unit: 'minutes', expiry: 'turn-start' } }] : [];
        if (mode === 'cold') tier.syntheticEffect = { duration: { value: 1, unit: 'minutes' },
          rules: [{ key: 'FlatModifier', selector: 'all-speeds', type: 'circumstance', value: -15 }] };
      }
    }
    const curatedRec = CURATED_RECURRING[slug];
    const recurring: SpellRecurringTemplate[] = (cached.rec ?? curatedRec ?? []).map((r) => ({
      ...r,
      ...(r.formula ? { formula: resolveRankDiceFormula(r.formula, rank, baseRank) } : {}),
    }));
    const curatedSynth = CURATED_SYNTHETIC_EFFECTS[slug];
    const syntheticEffect = curatedSynth ?? cached.se ?? null;
    const choices = (CURATED_CHOICES[slug] ?? cached.cho ?? []).filter(
      (c) => (c.minRank === undefined || rank >= c.minRank) && (c.maxRank === undefined || rank <= c.maxRank),
    );
    const saveOutcomes: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>> = cached.so
      ? structuredClone(cached.so)
      : {};
    if (slug === 'positive-attunement') {
      const tickFormula = resolveRankDiceFormula('(1 + floor((rank - 1) / 3))d8', rank, baseRank);
      if (saveOutcomes.failure?.recurring) saveOutcomes.failure.recurring.formula = tickFormula;
      if (saveOutcomes.criticalFailure?.recurring) saveOutcomes.criticalFailure.recurring.formula = tickFormula;
    }
    return {
      slug,
      uuid,
      name,
      baseRank,
      castRank: rank,
      auditStatus: cached.st,
      ...(cached.ex ? { exceptionReason: cached.ex } : {}),
      castChannel: cached.ch,
      dualLivingUndead: Boolean(cached.du),
      hasIncapacitation: Boolean(cached.inc),
      sustained: Boolean(cached.sus),
      maxTargets: cached.mt ?? null,
      halfOnFailure,
      choices,
      attackOutcomes,
      saveOutcomes,
      directEffects: {
        effectUuids: cached.eu ? [...cached.eu] : [],
        effectSelection: cached.es ?? 'all',
        syntheticEffect,
        tempHp: cached.thp ?? null,
        targetSide: cached.ts ?? 'self',
        conjuredShield: cached.sh ?? null,
        areaKind: cached.ak ?? null,
        areaSide: cached.as ?? null,
      },
      recurring,
      expandingAura: cached.ea ?? null,
      incarnate: cached.ic ?? null,
      summon: cached.sum ? spellSummonInfo({ slug: cached.sum }, rank) : null,
      counteract: Boolean(cached.ct),
      tabletopHint: cached.th ?? null,
      tempHpFromDamage: cached.vthp ?? null,
      afflictionUuid: cached.aff ?? null,
    };
  }
  return resolveSpellMechanicsUncached(spell, castRank);
}

/**
 * Fallback/генераторный разбор одного заклинания (вызывается скриптом generate-spell-catalog.ts по английским данным БД
 * и как резерв для пользовательских/неизвестных заклинаний).
 */
export function resolveSpellMechanicsUncached(spell: Any, castRank?: number | null): ResolvedSpellMechanics {
  const sys = spell?.system ?? spell?._source?.system ?? {};
  const slug = String(spell?.slug ?? sys.slug ?? '').toLowerCase();
  const name = String(spell?.name ?? slug);
  const uuid = typeof (spell?.uuid ?? spell?._stats?.compendiumSource) === 'string'
    ? String(spell.uuid ?? spell._stats.compendiumSource)
    : null;
  const baseRank = Math.max(1, Number(spell?.baseRank ?? sys.level?.value ?? 1) || 1);
  const rank = Math.max(baseRank, Math.min(10, Math.trunc(Number(castRank ?? spell?.rank ?? baseRank) || baseRank)));
  const traits: string[] = Array.isArray(sys.traits?.value) ? sys.traits.value.map((t: Any) => String(t).toLowerCase()) : [];
  const enHtml = String(sys.description?.value ?? '');
  const enPlain = plainText(enHtml);

  const isAttack = traits.includes('attack') || sys.defense?.passive?.statistic === 'ac';
  const hasSave =
    Boolean(sys.defense?.save?.statistic) ||
    Object.values((sys.overlays ?? {}) as Record<string, Any>).some((ov) => Boolean(ov?.system?.defense?.save?.statistic));
  const hasDamage =
    Object.keys((sys.damage ?? {}) as Record<string, Any>).length > 0 ||
    Object.values((sys.overlays ?? {}) as Record<string, Any>).some((ov) => Object.keys(ov?.system?.damage ?? {}).length > 0);
  const sustained = Boolean(sys.duration?.sustained);
  const hasIncapacitation = traits.includes('incapacitation');
  const dualLivingUndead = DUAL_LIVING_UNDEAD.has(slug);
  const summon = spellSummonInfo(spell, rank);
  const counteract = detectSpellCounteract(spell);
  const expandingAura = detectExpandingAuraSpell(spell);
  const incarnate = buildIncarnateSpec(spell);
  const conjuredShield = CONJURED_SHIELD_SPELLS[slug] ?? null;
  const tabletopHint = buildTabletopHint(spell, slug, enPlain, rank - baseRank);
  const tempHpFromDamage = VAMPIRIC_TEMP_HP_SPELLS[slug] ?? null;
  const afflictionUuid = resolveAfflictionUuid(spell);
  const directTempHp = DIRECT_TEMP_HP_SPELLS[slug] ?? null;

  // Ссылки на готовые эффекты в описании заклинания (уникальные).
  const effectUuids: string[] = [];
  const seenEff = new Set<string>();
  for (const m of enHtml.matchAll(EFFECT_LINK_RE)) {
    const u = m[1]!;
    if (seenEff.has(u)) continue;
    seenEff.add(u);
    effectUuids.push(u);
  }
  const firstEffDoc = effectUuids.length ? fromUuidSync?.(effectUuids[0]!) ?? null : null;
  const areaInfo = effectUuids.length ? spellAreaKind(spell, firstEffDoc) : null;
  const rankedFields = rankedSpellFields(sys, rank);
  const syntheticEffect = extractAutoModifierSyntheticEffect({ name, system: { ...rankedFields,
    description: { value: withRank(enHtml, rank, baseRank).split(/<strong>\s*Heightened/i)[0] } } }, slug);

  // Выбор варианта эффекта (мульти-облики вроде animal-form / dinosaur-form / element-embodied / darkvision).
  const choices = (CURATED_CHOICES[slug] ?? []).filter(
    (c) => (c.minRank === undefined || rank >= c.minRank) && (c.maxRank === undefined || rank <= c.maxRank),
  );
  const effectSelection: ResolvedSpellMechanics['directEffects']['effectSelection'] =
    effectUuids.length > 1 ? 'choose-one' : 'all';

  // Последствия атаки и спасброска.
  const attackOutcomes = isAttack ? parseAttackOutcomesFromSpell(spell, rank, baseRank, slug) : {};
  const saveOutcomes: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>> = {};

  if (slug === 'positive-attunement') {
    const tickFormula = resolveRankDiceFormula('(1 + floor((rank - 1) / 3))d8', rank, baseRank);
    saveOutcomes.criticalSuccess = { damageMultiplier: 0, endsSpell: true };
    saveOutcomes.success = { damageMultiplier: 1, endsSpell: true };
    saveOutcomes.failure = {
      damageMultiplier: 1,
      recurring: {
        trigger: 'caster-turn-end',
        action: 'damage',
        formula: tickFormula,
        damageType: 'vitality',
        doubled: false,
        targetMode: 'targets',
        durationRounds: 10,
        mode: 'mandatory',
      },
    };
    saveOutcomes.criticalFailure = {
      damageMultiplier: 2,
      recurring: {
        trigger: 'caster-turn-end',
        action: 'damage',
        formula: tickFormula,
        damageType: 'vitality',
        doubled: true,
        targetMode: 'targets',
        durationRounds: 10,
        mode: 'mandatory',
      },
    };
  } else if (hasSave) {
    const parsed = parseSpellSaveOutcomes(spell, rank);
    for (const key of ['criticalSuccess', 'success', 'failure', 'criticalFailure'] as const) {
      const t = parsed.outcomes[key];
      if (!t) continue;
      saveOutcomes[key] = {
        damageMultiplier: t.damageMultiplier ?? null,
        conditions: [...t.conditions],
        effectUuids: [...t.effectUuids],
        persistent: [...t.persistent],
        ...(tempHpFromDamage && (key === 'success' || key === 'failure' || key === 'criticalFailure')
          ? { tempHpFromDamage }
          : {}),
        ...(afflictionUuid && key === 'failure' ? { afflictionUuid, afflictionStartStage: 1 } : {}),
        ...(afflictionUuid && key === 'criticalFailure' ? { afflictionUuid, afflictionStartStage: 2 } : {}),
      };
    }
    if (afflictionUuid) {
      if (!saveOutcomes.failure) saveOutcomes.failure = { afflictionUuid, afflictionStartStage: 1 };
      if (!saveOutcomes.criticalFailure) saveOutcomes.criticalFailure = { afflictionUuid, afflictionStartStage: 2 };
    }
  }

  // Вторичные события из описания не являются последствиями первого спасброска.
  if (slug === 'divinity-leech' || slug === 'scroungers-glee') {
    for (const key of ['criticalSuccess','success','failure','criticalFailure'] as const) {
      const value = key === 'failure' ? 1 : key === 'criticalFailure' ? 2 : 0;
      saveOutcomes[key] = { damageMultiplier: 0, conditions: value ? [slug === 'divinity-leech'
        ? { slug: 'fatigued' } : { slug: 'frightened', value }] : [] };
    }
  }
  if (slug === 'rusting-grasp') {
    // Только начальный урон металлическому существу усиливается и зависит от степени.
    for (const key of ['failure', 'criticalFailure'] as const) {
      saveOutcomes[key] = { persistent: [{ damageType: 'untyped', formula: '2d6' }] };
    }
  }
  if (slug === 'dehydrate' || slug === 'blood-infusion') {
    const fire = slug === 'dehydrate';
    const count = fire ? 1 + 3 * Math.floor((rank - 1) / 2) : rank;
    const damageType = fire ? 'fire' : 'bleed';
    for (const key of ['criticalSuccess','success','failure','criticalFailure'] as const) {
      const formula = key === 'success' ? (fire ? 'floor(' + count + 'd6 / 2)' : String(rank))
        : (key === 'criticalFailure' ? count * 2 : count) + 'd6';
      saveOutcomes[key] = { damageMultiplier: 0, persistent: key === 'criticalSuccess' ? [] : [{ damageType, formula }] };
    }
  }
  if (['spellwrack','bloodspray-curse','begone','agitate'].includes(slug)) {
    for (const key of ['criticalSuccess','success','failure','criticalFailure'] as const) {
      saveOutcomes[key] = { damageMultiplier: 0 };
    }
  }

  // Повторяющиеся срабатывания.
  const recurring: SpellRecurringTemplate[] = (CURATED_RECURRING[slug] ?? []).map((r) => ({
    ...r,
    ...(r.formula ? { formula: resolveRankDiceFormula(r.formula, rank, baseRank) } : {}),
  }));

  if (slug === 'agitate' && recurring[0]) {
    const rec = recurring[0];
    rec.note = 'Если цель не шагала, не летала и не плыла за свой ход, нанесите ' + rec.formula + ' ментального урона.';
    for (const [outcome, durationRounds] of [['success', 1], ['failure', 2], ['criticalFailure', 4]] as const) {
      saveOutcomes[outcome] = { damageMultiplier: 0, recurring: { ...rec, durationRounds } };
    }
  }
  if (slug === 'regenerate' && rank >= 9 && recurring[0]) recurring[0].formula = '20';
  // Определение главного канала кнопки «Сотворить».
  let castChannel: SpellCastChannel;
  if (summon) castChannel = 'summon';
  else if (incarnate) castChannel = 'incarnate';
  else if (isAttack) castChannel = 'attack';
  else if (hasSave && slug !== 'positive-attunement') castChannel = 'save';
  else if (hasDamage || dualLivingUndead) castChannel = 'direct-damage';
  else if (slug === 'nullify') castChannel = 'effect';
  else if (counteract && !effectUuids.length && !syntheticEffect && !['pave-ground', 'wall-of-water', 'wall-of-virtue', 'hallowed-ground', 'hidden-mind', 'astral-labyrinth'].includes(slug)) castChannel = 'counteract';
  else if (effectUuids.length || syntheticEffect || directTempHp || conjuredShield || expandingAura || traits.includes('polymorph') || traits.includes('morph')) {
    castChannel = 'effect';
  } else {
    castChannel = 'narrative';
  }

  // Статус при первоначальном распределении.
  const exc = CURATED_EXCEPTION_SPELLS[slug];
  let auditStatus: SpellAuditStatus;
  if (exc) auditStatus = 'exception';
  else if (castChannel === 'narrative' && !sustained && !tabletopHint && !counteract && !expandingAura) auditStatus = 'narrative';
  else auditStatus = 'framework';

  const targetSide: ResolvedSpellMechanics['directEffects']['targetSide'] =
    areaInfo?.side ?? (String(sys.target?.value ?? '').trim() ? 'ally' : 'self');

  return {
    slug,
    uuid,
    name,
    baseRank,
    castRank: rank,
    auditStatus,
    ...(exc ? { exceptionReason: exc.reason } : {}),
    castChannel,
    dualLivingUndead,
    hasIncapacitation,
    sustained,
    maxTargets: fixedMaxTargetsOf({ system: rankedSpellFields(sys, rank) }, slug),
    halfOnFailure: HALF_ON_FAILURE_ATTACKS.has(slug),
    choices,
    attackOutcomes,
    saveOutcomes,
    directEffects: {
      effectUuids,
      effectSelection,
      syntheticEffect,
      tempHp: directTempHp,
      targetSide,
      conjuredShield,
      areaKind: areaInfo?.kind ?? null,
      areaSide: areaInfo?.side ?? null,
    },
    recurring,
    expandingAura,
    incarnate,
    summon,
    counteract,
    tabletopHint,
    tempHpFromDamage,
    afflictionUuid,
  };
}

/** Проверяет, накладывает ли атака половинный урон при провале (через единый каркас). */
export function spellHasHalfOnFailureUnified(spell: Any, actions?: 1 | 2 | 3 | null, variantId?: string | null): boolean {
  if (!spell) return false;
  return resolveSpellMechanics(spell, null, { actions, overlayId: variantId }).halfOnFailure;
}
