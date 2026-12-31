/**
 * Активации предметов (по модулю pf2e-item-activations и правилам PF2e).
 *
 * Извлекает активации из описаний физических предметов, списка особых предметов и рун свойства,
 * проверяет готовность (опознан, надет/в руках, инвестирован), тратит использования/расходники,
 * вешает эффекты, восстанавливает частоты по часам кампании и ночному отдыху.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { parseAfflictionFromHtml, type ParsedAffliction } from '@lodge/data';
import { EFFECT_LINK } from './view.ts';
import { effectIds, replaceRepeatedEffects } from './actions.ts';
import {activePreparedStaffId, temporaryStaffCharges} from './spellcasting.ts';
import { combatCard } from './combat-cards.ts';
import { requiresHost, preparationOnly } from './gear.ts';
import { baneChoice, baneChoices } from './bane.ts';
import { isAlchemicalBomb, isSpecialAmmo } from './ammo.ts';
import { buildItemSpellView, type ItemSpellFullView } from './item-spells.ts';

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

export interface ActivationRollSpec {
  formula: string;
  kind: 'healing' | 'damage';
  damageType: string;
  fullRestore?: boolean;
  checkHint?: string;
  skillCheck?: GearCheck;
  timerUnit?: 'hours'|'rounds';
  plainLabel?: string;
}

export interface ActivationConditionDuration {
  value: number;
  unit: 'rounds' | 'minutes' | 'hours' | 'days' | 'unlimited' | 'encounter';
  expiry?: 'turn-start' | 'turn-end' | null;
  expiryOwner?: 'origin' | 'target';
}

export interface ActivationConditionStacking {
  increment: number;
  max: number;
  resetDurationOnRepeat?: boolean;
}

export interface ActivationConditionEffect {
  slug: string;
  value?: number | null;
  duration?: ActivationConditionDuration | null;
  stacking?: ActivationConditionStacking | null;
}

export interface ActivationSaveTier {
  conditions: ActivationConditionEffect[];
  effectUuids: string[];
}

export type SaveOutcomeKey = 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure';

export interface ActivationSaveSpec {
  affliction?: ParsedAffliction;
  cloud?: number;
  shape?:'line'|'cone'|'burst';
  statistic: 'fortitude' | 'reflex' | 'will';
  dc: number;
  basic: boolean;
  selfConditions: ActivationConditionEffect[];
  outcomes: Partial<Record<SaveOutcomeKey, ActivationSaveTier>>;
}

export interface ActivationLightToggle {
  domain: string;
  option: string;
  bright: number;
  dim: number;
  effectSlug: string;
  hasNativeLight: boolean;
}

export interface ItemActivationView {
  itemId: string;
  incapacitationLevel?: number;
  activationId: string;
  itemName: string;
  name: string;
  img: string | null;
  glyph: string | null;
  traits: string[];
  frequency: string | null;
  uses: { value: number; max: number } | null;
  exhausted: boolean;
  ready: boolean;
  readyHint: string | null;
  effectUuid: string | null;
  spellUuid: string | null;
  spellRank: number | null;
  /** Полные боевые сведения встроенного заклинания (Блок 3.1). */
  spell?: ItemSpellFullView | null;
  consumable: boolean;
  /** Расходник без готовой автоматики: сначала показать окно подтверждения списания (Блок 3.2). */
  needsConfirm?: boolean;
  confirmationText?: string;
  /** Препарат с испытанием Стойкости и стадиями (применяется на себя, Блок 3.2). */
  drugAffliction?: ParsedAffliction | null;
  /** Можно применять на союзника (зелья, эликсиры, мутагены, масла, Блок 3.3). */
  allowAllyTarget?: boolean;
  roll?: ActivationRollSpec | null;
  save?: ActivationSaveSpec | null;
  lightActive?: boolean;
  description: string;
}

export interface ActivationUseResult {
  itemName: string;
  activationName: string;
  effectApplied: string | null;
  spellUuid: string | null;
  spellRank: number | null;
  consumed: boolean;
  rollResult?: Any;
  note?: string | null;
  cancelled?: boolean;
  /** Для небоевых встроенных заклинаний: открыть карточку заклинания на нужном ранге. */
  openSpellCard?: { uuid: string; rank: number | null } | null;
}

/** Особые эффекты предметов из модуля pf2e-item-activations. */
const SPECIFIC_ITEM_EFFECTS: Record<string, Record<number, string>> = {
  wayfinder: {
    0: 'Compendium.pf2e.spell-effects.Item.cVVZXNbV0nElVOPZ',
  },
};

const SPECIFIC_RUNE_EFFECTS: Record<string, string> = {
  serrating: 'Compendium.pf2e-item-activations.item-activations-effects.Item.1C03aDctDrAWXgf1',
};

const INVISIBLE_CONDITION_UUID = 'Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML';
const LIGHT_SPELL_ID = 'WBmvzNDfpwka3qT4';

const CONDITION_ID_TO_SLUG: Record<string, string> = {
  XgEqL1kFApUbl5Z2: 'blinded',
  i3OJZU2nk64Df3xm: 'clumsy',
  DmAIPqOBomZ7H95W: 'concealed',
  yblD8fOR1J8rDwEQ: 'confused',
  '9qGBRpbX9NEwtAAr': 'controlled',
  TkIyaNPgTZFBCCuh: 'dazzled',
  '9PR9y0bi4JPKnHPR': 'deafened',
  '3uh1r86TzbQvosxv': 'doomed',
  '4D2KBtexWXa6oUMR': 'drained',
  D5mg6Tc7Jzrj6ro7: 'encumbered',
  MIRkyAjyBeXivMa7: 'enfeebled',
  AdPVz7rbaVSRxHFg: 'fascinated',
  HL2l2VRSaQHu9lUw: 'fatigued',
  sDPxOjQ9kx2RZE8D: 'fleeing',
  TBSHQspnbcqxsmjL: 'frightened',
  kWc1fhmv9LBiTuei: 'grabbed',
  iU0fEDdBp3rXpTMC: 'hidden',
  eIcWbB5o3pP6OIMe: 'immobilized',
  zJxUflt9np0q4yML: 'invisible',
  AJh5ex99aV6VTggg: 'off-guard',
  '6uEgoh53GbXuHpTF': 'paralyzed',
  dTwPJuKgBQCMxixg: 'petrified',
  j91X7x0XSomq8d60: 'prone',
  nlCjDvLMf2EkV2dl: 'quickened',
  VcDeM8A5oI6VqhbM: 'restrained',
  fesd1n5eVhpCSS18: 'sickened',
  xYTAsEpcJE1Ccni3: 'slowed',
  dfCMdR4wnpbYNTix: 'stunned',
  e1XGnhKNSQIm5IXg: 'stupefied',
  Yl48xTdMh3aeQYL2: 'wounded',
  fBnFDH2MTzgFijKf: 'unconscious',
};

const VALUED_CONDITIONS = new Set([
  'clumsy',
  'doomed',
  'drained',
  'enfeebled',
  'frightened',
  'sickened',
  'slowed',
  'stunned',
  'stupefied',
  'wounded',
]);

const CONDITION_WORD_PATTERNS: readonly { slug: string; re: RegExp }[] = [
  { slug: 'off-guard', re: /(?:^|[^a-zа-яё])(?:off-guard|flat-footed|застигнут[а-яё]*\s+врасплох|врасплох)(?=[^a-zа-яё]|$)/gi },
  { slug: 'blinded', re: /(?:^|[^a-zа-яё])(?:blinded|слепот[а-яё]*|ослепш[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'dazzled', re: /(?:^|[^a-zа-яё])(?:dazzled|ослепл[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'concealed', re: /(?:^|[^a-zа-яё])(?:concealed|скрыт(?:ый|ая|ое|ые|а|о|ы)?)(?=[^a-zа-яё]|$)/gi },
  { slug: 'confused', re: /(?:^|[^a-zа-яё])(?:confused|замешательств[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'clumsy', re: /(?:^|[^a-zа-яё])(?:clumsy|неуклюж[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'deafened', re: /(?:^|[^a-zа-яё])(?:deafened|глухот[а-яё]*|оглох[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'doomed', re: /(?:^|[^a-zа-яё])(?:doomed|обреч[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'drained', re: /(?:^|[^a-zа-яё])(?:drained|истощ[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'enfeebled', re: /(?:^|[^a-zа-яё])(?:enfeebled|ослаблен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'fascinated', re: /(?:^|[^a-zа-яё])(?:fascinated|заворож[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'fatigued', re: /(?:^|[^a-zа-яё])(?:fatigued|утомл[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'fleeing', re: /(?:^|[^a-zа-яё])(?:fleeing|бегств[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'frightened', re: /(?:^|[^a-zа-яё])(?:frightened|напуган[а-яё]*|испуган[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'grabbed', re: /(?:^|[^a-zа-яё])(?:grabbed|схвачен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'immobilized', re: /(?:^|[^a-zа-яё])(?:immobilized|обездвижен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'invisible', re: /(?:^|[^a-zа-яё])(?:invisible|невидим[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'paralyzed', re: /(?:^|[^a-zа-яё])(?:paralyzed|парализован[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'petrified', re: /(?:^|[^a-zа-яё])(?:petrified|окамен[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'prone', re: /(?:^|[^a-zа-яё])(?:prone|ничком)(?=[^a-zа-яё]|$)/gi },
  { slug: 'quickened', re: /(?:^|[^a-zа-яё])(?:quickened|ускорен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'restrained', re: /(?:^|[^a-zа-яё])(?:restrained|сдержива[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'sickened', re: /(?:^|[^a-zа-яё])(?:sickened|тошнот[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'slowed', re: /(?:^|[^a-zа-яё])(?:slowed|замедлен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'stunned', re: /(?:^|[^a-zа-яё])(?:stunned|ошеломл[её]н[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'stupefied', re: /(?:^|[^a-zа-яё])(?:stupefied|одурманен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'wounded', re: /(?:^|[^a-zа-яё])(?:wounded|ранен[а-яё]*)(?=[^a-zа-яё]|$)/gi },
  { slug: 'unconscious', re: /(?:^|[^a-zа-яё])(?:unconscious|без\s+сознания)(?=[^a-zа-яё]|$)/gi },
];

const SAVE_STAT_LABELS: Record<'fortitude' | 'reflex' | 'will', string> = {
  fortitude: 'Стойкость',
  reflex: 'Рефлекс',
  will: 'Воля',
};

export interface ActivationDuration {
  value: number;
  unit: 'rounds' | 'minutes' | 'hours' | 'days' | 'unlimited' | 'encounter';
  expiry?: 'turn-start' | 'turn-end';
}

export interface SyntheticEffectSpec {
  name: string;
  img: string | null;
  slug: string;
  level: number;
  duration: ActivationDuration;
  description: string;
  rules: Json[];
}

/** Особые предметы из модуля pf2e-item-activations (несколько активаций в компендиуме). */
const ITEM_ACTIVATION_UUIDS: Record<string, string[]> = {
  'necklace-of-fireballs-i': [
    'Compendium.pf2e-item-activations.item-activations.Item.lqtdTRgTshlvHbBo',
    'Compendium.pf2e-item-activations.item-activations.Item.t6HTVsHUgAqldtvI',
  ],
  'necklace-of-fireballs-ii': [
    'Compendium.pf2e-item-activations.item-activations.Item.ecumqlljtkc2Bkgo',
    'Compendium.pf2e-item-activations.item-activations.Item.rS9FwyPGQSrWQDNt',
    'Compendium.pf2e-item-activations.item-activations.Item.mByGznxno8ZpU9sk',
  ],
  'necklace-of-fireballs-iii': [
    'Compendium.pf2e-item-activations.item-activations.Item.SSGKXVrPXAgna7AF',
    'Compendium.pf2e-item-activations.item-activations.Item.lVtreTMYAl9a35gp',
  ],
  'necklace-of-fireballs-iv': [
    'Compendium.pf2e-item-activations.item-activations.Item.kfUmrBRH5hpP84kt',
    'Compendium.pf2e-item-activations.item-activations.Item.Dit6TXiLgGI9k8QS',
    'Compendium.pf2e-item-activations.item-activations.Item.WZvNuKJ0MeVOV5Nf',
  ],
  'necklace-of-fireballs-v': [
    'Compendium.pf2e-item-activations.item-activations.Item.qpoB77SHuhS9GcWB',
    'Compendium.pf2e-item-activations.item-activations.Item.XHgxg6ob3jrt4vwH',
    'Compendium.pf2e-item-activations.item-activations.Item.BPrLb4GeqOPxftTx',
  ],
  'necklace-of-fireballs-vi': [
    'Compendium.pf2e-item-activations.item-activations.Item.TzFy6TQHPBYBxpbW',
    'Compendium.pf2e-item-activations.item-activations.Item.5UNccqWC1tRtDgJb',
    'Compendium.pf2e-item-activations.item-activations.Item.QWU5oMuz63F1AGQr',
  ],
  'necklace-of-fireballs-vii': [
    'Compendium.pf2e-item-activations.item-activations.Item.RvLuRp44Yt05VPC1',
    'Compendium.pf2e-item-activations.item-activations.Item.qoPLOwnV6cUNDfbm',
    'Compendium.pf2e-item-activations.item-activations.Item.FiTWYupOvU5vZ9c7',
  ],
  'ring-of-torag': [
    'Compendium.pf2e-item-activations.item-activations.Item.STS9lnXLFGYeCVpz',
    'Compendium.pf2e-item-activations.item-activations.Item.mBoDXpeUodhvbhpb',
  ],
  'the-whispering-reeds': [
    'Compendium.pf2e-item-activations.item-activations.Item.Ggy8zHKPaWbTBtzZ',
    'Compendium.pf2e-item-activations.item-activations.Item.BQUty2wwD2yk4Bb2',
    'Compendium.pf2e-item-activations.item-activations.Item.9iizr1wZ8PCtkdCZ',
  ],
};

/** Руны свойства оружия/доспеха с активациями (pf2e-item-activations). */
const RUNE_ACTIVATION_UUIDS: Record<string, string> = {
  advancing: 'Compendium.pf2e.equipment-srd.Item.45zjE7pj6FUHuz3K',
  animated: 'Compendium.pf2e.equipment-srd.Item.DCPsilr8wbPXxTUv',
  antimagic: 'Compendium.pf2e.equipment-srd.Item.o02lg3k1RBoFXVFV',
  bolkasBlessing: 'Compendium.pf2e.equipment-srd.Item.AgDNThyJHtsp1Vjt',
  bloodthirsty: 'Compendium.pf2e.equipment-srd.Item.fqnjZzwBi9GH4CXO',
  brilliant: 'Compendium.pf2e.equipment-srd.Item.LbdnZFlyLFdAE617',
  called: 'Compendium.pf2e.equipment-srd.Item.QHc7AnKoMpcqsI2d',
  cavernsHeart: 'Compendium.pf2e.equipment-srd.Item.IA7ySNhJxINR7x2e',
  coating: 'Compendium.pf2e.equipment-srd.Item.y9RUbQec9zGeqqcE',
  conducting: 'Compendium.pf2e.actionspf2e.Item.BKnN9la3WNrRgZ6n',
  cunning: 'Compendium.pf2e.equipment-srd.Item.T4gTHDKJ0HI10p3y',
  deathdrinking: 'Compendium.pf2e.equipment-srd.Item.4DXupoMmwenFn4Kc',
  deathless: 'Compendium.pf2e.equipment-srd.Item.kOEZCUTCPCqCFoJf',
  deflecting: 'Compendium.pf2e.equipment-srd.Item.djfRlJTck2pVnIjA',
  earthbinding: 'Compendium.pf2e.equipment-srd.Item.OClYfRHzoynib6wX',
  energizing: 'Compendium.pf2e.equipment-srd.Item.Qqh586pudsEqITUk',
  energyAdaptive: 'Compendium.pf2e.equipment-srd.Item.DAWaXFtevHLUJxHB',
  ethereal: 'Compendium.pf2e.equipment-srd.Item.q70WXJO1rswduHuT',
  extending: 'Compendium.pf2e.equipment-srd.Item.bJORQsO9E1JCJh6i',
  fanged: 'Compendium.pf2e.equipment-srd.Item.pcGdJvwun0tjrUTz',
  flickering: 'Compendium.pf2e.equipment-srd.Item.p6RmUi2zCSmjd737',
  flurrying: 'Compendium.pf2e.equipment-srd.Item.GNX0BNOoCSOYPedi',
  gliding: 'Compendium.pf2e.equipment-srd.Item.A2Z7Mh8A59wZb5vv',
  greaterAdvancing: 'Compendium.pf2e.equipment-srd.Item.1neYjXMc4srH7KQ0',
  greaterBolkasBlessing: 'Compendium.pf2e.equipment-srd.Item.AgDNThyJHtsp1Vjt',
  greaterBrilliant: 'Compendium.pf2e.equipment-srd.Item.n8MonEa4ZBdvEovc',
  greaterExtending: 'Compendium.pf2e.equipment-srd.Item.WHwprq9Xym2DOr2x',
  greaterFanged: 'Compendium.pf2e.equipment-srd.Item.cvb47A6K1w7RfNiv',
  greaterHauling: 'Compendium.pf2e.equipment-srd.Item.o0XXVVymB8kluwLK',
  greaterInvisibility: 'Compendium.pf2e.equipment-srd.Item.bxz885LMjLCkpDq3',
  greaterKolssOath: 'Compendium.pf2e.equipment-srd.Item.BuQsMeD7IP4mvDCQ',
  greaterSunweave: 'Compendium.pf2e.equipment-srd.Item.mDEkOSueuDOFW6V2',
  greaterSwallowSpike: 'Compendium.pf2e.equipment-srd.Item.ciykvIC4SFFxIfUw',
  greaterTruddsStrength: 'Compendium.pf2e.equipment-srd.Item.wvo5Qaj5qn7jFHaA',
  greaterWinged: 'Compendium.pf2e.equipment-srd.Item.Ztb4xv4UGZbF32TE',
  hauling: 'Compendium.pf2e.equipment-srd.Item.2ovu1AioLLff9p8w',
  holy: 'Compendium.pf2e.equipment-srd.Item.DH0kB9Wbr5pDeunX',
  invisibility: 'Compendium.pf2e.equipment-srd.Item.VDudQ4x2ozosAbTb',
  immovable: 'Compendium.pf2e.equipment-srd.Item.n8nLwFR4VFFmAny5',
  impossible: 'Compendium.pf2e.equipment-srd.Item.uU4VC8OlhDHslT4i',
  kolssOath: 'Compendium.pf2e.equipment-srd.Item.tvFMexALNZ70NVwh',
  magnetizing: 'Compendium.pf2e.equipment-srd.Item.jrjwukkie7Y7wkxu',
  majorFanged: 'Compendium.pf2e.equipment-srd.Item.qL1S3vGfv8Dh5yAE',
  majorSunweave: 'Compendium.pf2e.equipment-srd.Item.yYCZXExIR7b9PO4V',
  majorSwallowSpike: 'Compendium.pf2e.equipment-srd.Item.RRFyASbHcdclympe',
  malleable: 'Compendium.pf2e.equipment-srd.Item.eHfL8Apfx4fxGksT',
  misleading: 'Compendium.pf2e.equipment-srd.Item.68rHNRZmlnyaUbBF',
  pacifying: 'Compendium.pf2e.equipment-srd.Item.R8I13CDRzvpVXOVe',
  portable: 'Compendium.pf2e.equipment-srd.Item.VYXAdLJdF0XSeX5m',
  quickstrike: 'Compendium.pf2e.equipment-srd.Item.KnZL0xPWDzQx9vWQ',
  raiment: 'Compendium.pf2e.equipment-srd.Item.iTxqImupNnm8gvoe',
  safeguarding: 'Compendium.pf2e.equipment-srd.Item.f4GQdPIDAl058wfs',
  serrating: 'Compendium.pf2e.equipment-srd.Item.SV7W0lC2d8mfYuhy',
  shifting: 'Compendium.pf2e.equipment-srd.Item.roeYtwlIe65BPMJ1',
  sidestepping: 'Compendium.pf2e.equipment-srd.Item.E4iDTr5likUCR6gz',
  sinisterKnight: 'Compendium.pf2e.equipment-srd.Item.QDYPr19De3TBIysx',
  sizeChanging: 'Compendium.pf2e.equipment-srd.Item.Z5FvYWLEpWVo3PUF',
  spellReservoir: 'Compendium.pf2e.equipment-srd.Item.payq4TwkN2BRF6fs',
  soaring: 'Compendium.pf2e.equipment-srd.Item.CJtn848AL7Q0Lxf2',
  sunweave: 'Compendium.pf2e.equipment-srd.Item.81Ejj6xXLN3l6uDb',
  swallowSpike: 'Compendium.pf2e.equipment-srd.Item.BKjwg0TEGioiYpz1',
  swarming: 'Compendium.pf2e.equipment-srd.Item.z8nKK4rSUGQVT2t9',
  truddsStrength: 'Compendium.pf2e.equipment-srd.Item.I8XecIUYhwagAnXv',
  unholy: 'Compendium.pf2e.equipment-srd.Item.gmMrJREf4JSHd2dZ',
  vorpal: 'Compendium.pf2e.equipment-srd.Item.6xaxxKfvXED6LfIY',
  winged: 'Compendium.pf2e.equipment-srd.Item.ds7j3D8IIyxWd2XI',
};

const ACTIVATABLE_TYPES = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable']);
const SPELL_LINK = /@UUID\[(Compendium\.[\w-]+\.spells-srd\.Item\.[^\]]+)\]/;

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseGlyph(block: string): string | null {
  const glyphTag = /@Glyph\[\s*(?:Action\s+)?([123]|Reaction|Free)\s*\]/i.exec(block);
  if (glyphTag) {
    const raw = glyphTag[1]!.toLowerCase();
    if (raw === 'reaction') return 'R';
    if (raw === 'free') return 'F';
    return raw;
  }
  const spanTag = /<span class="(?:action-glyph|pf2-icon)">([^<]+)<\/span>/i.exec(block);
  if (spanTag) {
    const raw = spanTag[1]!.trim().toLowerCase();
    if (raw === 'a' || raw === '1') return '1';
    if (raw === 'd' || raw === '2') return '2';
    if (raw === 't' || raw === '3') return '3';
    if (raw === 'r') return 'R';
    if (raw === 'f') return 'F';
  }
  return null;
}

interface ParsedFrequency {
  max: number;
  per: 'day' | 'PT1H' | 'PT10M' | 'PT1M' | 'round';
  label: string;
}

function parseFrequency(block: string): ParsedFrequency | null {
  const match = /<strong>\s*(?:Частота|Frequency)\s*:?\s*<\/strong>\s*([^<\n]+)/i.exec(block);
  if (!match) return null;
  const raw = match[1]!.trim();
  const lower = raw.toLowerCase();
  const count =
    /\b(?:трижды|three times|3\s*(?:раза|times))\b/i.test(lower)
      ? 3
      : /\b(?:дважды|twice|2\s*(?:раза|times))\b/i.test(lower)
        ? 2
        : 1;
  let per: ParsedFrequency['per'] | null = null;
  if (/(?:день|сутк|day)/i.test(lower)) per = 'day';
  else if (/(?:час|hour)/i.test(lower)) per = 'PT1H';
  else if (/(?:10\s*мин|10\s*min)/i.test(lower)) per = 'PT10M';
  else if (/(?:минут|minute)/i.test(lower)) per = 'PT1M';
  else if (/(?:раунд|round|ход|turn)/i.test(lower)) per = 'round';
  if (!per) return null;
  return { max: count, per, label: raw };
}

function frequencySeconds(per: string): number | null {
  if (per === 'round') return 6;
  if (per === 'PT1M') return 60;
  if (per === 'PT10M') return 600;
  if (per === 'PT1H') return 3600;
  if (per === 'day') return 86400;
  return null;
}

/** Разбирает готовность предмета к активации по правилам PF2e (pf2e-item-activations). */
export function isActivationReady(item: Any): { ready: boolean; hint: string | null } {
  if (!item) return { ready: false, hint: 'Предмет не найден' };
  if (item.isIdentified === false) return { ready: false, hint: 'Сначала опознай предмет' };
  if ((Number(item.quantity ?? item.system?.quantity ?? 1) || 0) <= 0) return { ready: false, hint: 'Закончились (0 шт.)' };
  const equipped = item.system?.equipped ?? {};
  const carry = String(equipped.carryType ?? 'worn');
  if (carry === 'dropped') return { ready: false, hint: 'Предмет брошен на землю' };
  if (carry === 'stowed') return { ready: false, hint: 'Достань из сумки' };
  if (item.type === 'ammo' && baneChoices(item).length && !baneChoice(item))
    return { ready: false, hint: 'Сначала выберите вид существ в снаряжении' };

  if(item.type==='effect' && item.slug==='lodge-dose-meal'){
    const left=Number(item.flags?.lodge?.mealAt??0)-Number(G.game?.time?.worldTime??0);
    return left>0?{ready:false,hint:'Плотная еда займёт не меньше 10 минут. Осталось минимум '+Math.ceil(left/60)+' мин.'}:{ready:true,hint:null};
  }
  if(item.type==='effect' && item.slug?.startsWith('lodge-dose-')){
    const left=Number(item.flags?.lodge?.nextBreath??0)-Number(G.game?.time?.worldTime??0);
    return left>0?{ready:false,hint:'Восстановление · ещё '+Math.ceil(left/6)+' р.'}:{ready:true,hint:null};
  }
  if(requiresHost(item)||item.flags?.lodge?.gearHost) {
    const host=item.actor?.items?.get(item.flags?.lodge?.gearHost);
    if(!host || host===item || requiresHost(host))return {ready:false,hint:'Сначала прикрепите в снаряжении'};
    if (item.slug === 'copper-penny') {
      if (host.system.category !== 'unarmored' || item.actor.wornArmor?.id !== host.id)
        return { ready: false, hint: 'Наденьте одежду с монеткой вместо доспеха' };
      if (!(item.actor.skills?.acrobatics?.rank >= 2))
        return { ready: false, hint: 'Нужно быть экспертом Акробатики или выше' };
      const prone = item.actor.getCondition('prone');
      if (!prone || prone.isLocked) return { ready: false, hint: 'Нужно быть сбитым ничком и иметь возможность встать' };
    }
    if(item.slug?.startsWith('ruby-capacitor') && activePreparedStaffId(item.actor)!==host.id)
      return {ready:false,hint:'Сначала подготовьте этот посох на день'};
    const ready=isActivationReady(host);
    return ready.ready?ready:{ready:false,hint:host.name+' · '+ready.hint};
  }
  const usage = item.system?.usage ?? {};
  const usageType = String(usage.type ?? 'carried');
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const needInvest = traits.includes('invested') || (item.isInvested !== null && item.isInvested !== undefined);

  if (usageType === 'held') {
    const needHands = Math.max(1, Number(usage.hands ?? 1) || 1);
    if (carry !== 'held' || (Number(equipped.handsHeld ?? 0) || 0) < needHands) {
      return { ready: false, hint: traits.includes('free-hand') ? 'Надень предмет (свободная рука)' : needHands > 1 ? 'Возьми в две руки' : 'Возьми в руку' };
    }
  } else if (usageType === 'worn') {
    const slotted = item.type === 'armor' || Boolean(usage.where);
    if (carry !== 'worn' || (slotted && !equipped.inSlot)) {
      return { ready: false, hint: 'Надень предмет' };
    }
  }

  if (needInvest && item.isInvested !== true && carry === 'worn') {
    return { ready: false, hint: 'Инвестируй предмет (◆)' };
  }
  if (needInvest && item.isInvested !== true && usageType === 'held' && item.type !== 'consumable') {
    return { ready: false, hint: 'Инвестируй предмет (◆)' };
  }
  return { ready: true, hint: null };
}

function parseSpellFromBlock(block: string, itemLevel: number): { uuid: string; rank: number } | null {
  return parseSpellsFromBlock(block, itemLevel)[0] ?? null;
}

function parseSpellsFromBlock(block: string, itemLevel: number): { uuid: string; rank: number; name?: string }[] {
  const out: { uuid: string; rank: number; name?: string }[] = [];
  const seen = new Set<string>();
  const globalRe = new RegExp(SPELL_LINK.source, 'gi');
  for (const match of block.matchAll(globalRe)) {
    const rawUuid = match[1]!;
    const doc = G.fromUuidSync?.(rawUuid);
    const uuid = String(doc?.uuid ?? rawUuid);
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const traits: string[] = Array.isArray(doc?.system?.traits?.value) ? doc.system.traits.value : [];
    const name = typeof doc?.name === 'string' && doc.name ? doc.name : (match[2] || undefined);
    if (traits.includes('cantrip') || doc?.isCantrip) {
      out.push({ uuid, rank: 0, ...(name ? { name } : {}) });
      continue;
    }
    const around = block.slice(Math.max(0, (match.index ?? 0) - 55), Math.min(block.length, (match.index ?? 0) + match[0]!.length + 35));
    const rankMatch =
      /(\d+)[-\sа-яёstndrdth]*(?:ранг|уровн|rank|level)/i.exec(around) ??
      /(\d+)[-\sа-яёstndrdth]*(?:ранг|уровн|rank|level)/i.exec(block);
    const baseRank = Math.max(1, Number(doc?.baseRank ?? doc?.system?.level?.value ?? Math.ceil(itemLevel / 2)) || 1);
    const rank = rankMatch ? Math.max(baseRank, Math.min(10, Number(rankMatch[1]))) : baseRank;
    out.push({ uuid, rank, ...(name ? { name } : {}) });
  }
  return out;
}

function parseEffectFromBlock(block: string): string | null {
  const match = new RegExp(EFFECT_LINK.source).exec(block);
  if (!match) return null;
  return G.fromUuidSync?.(match[1]!)?.uuid ?? match[1]!;
}

const PAREN_TRAIT_ALIASES: [RegExp, string][] = [
  [/\b(?:interact|manipulate)\b|воздейств|взаимодейств|манипуляц/i, 'manipulate'],
  [/\b(?:concentrate|envision|command|cast a spell)\b|концентрац|мыслен\w*\s+образ|команд|сотворен/i, 'concentrate'],
  [/\bauditory\b|слухов/i, 'auditory'],
  [/\bvisual\b|визуальн/i, 'visual'],
  [/\bmove\b|перемещен/i, 'move'],
  [/\battack\b|атак/i, 'attack'],
];

function parseTraitsFromBlock(block: string): string[] {
  const head = block.split(/<\/p>/i)[0] ?? '';
  const list: string[] = [];
  const add = (slug: string): void => {
    const clean = slug.trim().toLowerCase();
    if (clean && !list.includes(clean)) list.push(clean);
  };
  for (const match of head.matchAll(/@Trait\[([^\]|]+)(?:\|[^\]]*)?\](?:\{[^}]*\})?/gi)) {
    add(match[1] ?? '');
  }
  const strippedHead = head
    .replace(/@(?:Trait|Glyph)\[[^\]]*\](?:\{[^}]*\})?/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  for (const paren of strippedHead.matchAll(/\(([^)]+)\)/g)) {
    const inner = paren[1] ?? '';
    for (const [re, slug] of PAREN_TRAIT_ALIASES) {
      if (re.test(inner)) add(slug);
    }
  }
  return list;
}

interface RawActivation {
  activationId: string;
  name: string;
  glyph: string | null;
  traits: string[];
  frequency: ParsedFrequency | null;
  /** Общий ключ частоты для нескольких заклинаний из одного блока «once per day» (cast X or Y). */
  frequencyKey?: string;
  effectUuid: string | null;
  durationOverride: ActivationDuration | null;
  syntheticEffect: SyntheticEffectSpec | null;
  spellUuid: string | null;
  spellRank: number | null;
  drugAffliction?: ParsedAffliction | null;
  allowAllyTarget?: boolean;
  roll?: ActivationRollSpec | null;
  save?: ActivationSaveSpec | null;
  lightToggle?: ActivationLightToggle | null;
  description: string;
}

const SLUG_PACK_CACHE = new WeakMap<object, Map<string, string>>();

function packSlugMap(packId: string): Map<string, string> {
  const pack = G.game?.packs?.get?.(packId);
  const index = pack?.index;
  if (!index || typeof index !== 'object') return new Map();
  const cached = SLUG_PACK_CACHE.get(index);
  if (cached) return cached;
  const map = new Map<string, string>();
  const entries = typeof index.values === 'function' ? index.values() : Array.isArray(index) ? index : [];
  for (const entry of entries as Iterable<Any>) {
    if (!entry?._id) continue;
    const rawSlug = String(entry.slug ?? entry.system?.slug ?? '').trim().toLowerCase();
    const uuid = typeof entry.uuid === 'string' && entry.uuid ? entry.uuid : `Compendium.${packId}.Item.${entry._id}`;
    if (rawSlug && !map.has(rawSlug)) map.set(rawSlug, uuid);
    const rawName = String(entry.name ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (rawName && !map.has(rawName)) map.set(rawName, uuid);
  }
  SLUG_PACK_CACHE.set(index, map);
  return map;
}

function resolveSlugEffectUuid(slug: string): string | null {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return null;
  const baseSlug = cleanSlug.replace(/-(?:minor|lesser|moderate|greater|major|true)$/, '');
  if (baseSlug === 'potion-of-resistance') return null;
  const candidates = [`effect-${cleanSlug}`, `activation-effect-${cleanSlug}`];
  if (baseSlug !== cleanSlug) {
    candidates.push(`effect-${baseSlug}`, `activation-effect-${baseSlug}`);
  }
  for (const packId of ['pf2e.equipment-effects', 'pf2e-item-activations.item-activations-effects']) {
    const map = packSlugMap(packId);
    for (const candidate of candidates) {
      const hit = map.get(candidate);
      if (hit) return hit;
    }
  }
  return null;
}

// Для этих предметов d20 проверяет противодействие. Он не меняет ОЗ.
const itemCounteracts:Record<string,[number,number|null,string]>={
  'absolute-solvent-lesser':[9,3,'против клея'], 'absolute-solvent-moderate':[19,6,'против клея'], 'absolute-solvent-greater':[28,9,'против клея'],
  'salve-of-antiparalysis':[22,3,'против паралича'], 'salve-of-antiparalysis-greater':[31,6,'против паралича'],
  'panacea':[20,7,'против проклятия, болезни, волшебной слепоты или глухоты'],
  'mana-rattler-liniment':[15,5,'против яда или болезни'], 'philter-of-empty-dreams':[15,4,'против зависимости'],
  'fu-water':[9,3,'против духа'], 'antimagic':[26,7,'против заклинания'],
  'brilliant':[19,5,'против магической тьмы'], 'greaterBrilliant':[31,9,'против магической тьмы'],
  'dispelling-sliver':[29,8,'против одного заклинания'], 'flame-navette':[22,8,'по правилам Решимости'],
  'truesight-potion':[25,7,'при первой проверке истинного зрения'],
};
for(const [prefix,values,ranks,hint] of [
  ['bottled-catharsis',[8,14,19,28],[2,4,6,9],'против эмоционального эффекта'],
  ['surging-serum',[8,14,19,28],[2,4,6,9],'против нарушения контроля мышц'],
  ['contagion-metabolizer',[11,19,30],[3,6,10],'против сильнейшего яда или болезни, для болезни через 10 минут'],
  ['psyche-salts',[11,17,27],[2,4,8],'против влияния на разум'],
  ['potion-of-annulment',[17,24,30],[],'против старшей сверхъестественной сделки'],
] as const)values.forEach((value,i)=>itemCounteracts[prefix+'-'+['lesser','moderate','greater','major'][i]]=[value,ranks[i]??null,hint]);
// Проверку запускает сам предмет. Итог сравнивают с защитой цели за столом.
// Правила с альтернативой дают выбор до броска, оба варианта тратят один и тот же экземпляр.
type GearCheck = {fortune?:boolean; statistic:string; action:string; title:string; hint:string; value?:number; type?:'status'|'circumstance'|'item'};
const gearChecks:Record<string,GearCheck[]> = {
  'eye-of-apprehension':[{statistic:'perception',action:'initiative',title:'Инициатива по Восприятию',fortune:true,hint:'Внесите лучший результат в порядок хода.'}],
  'breath-of-freedom':['acrobatics','athletics'].map(statistic=>({statistic,action:'escape',title:'Высвободиться · '+(statistic==='athletics'?'Атлетика':'Акробатика'),hint:'Сравните с КС удерживающего эффекта. При успехе снимите соответствующее состояние. При необходимости учтите штраф за повторные атаки.'})),
  'navigators-feather':['sense-direction','track'].map(action=>({statistic:'survival',action,fortune:true,title:action==='track'?'Выслеживание':'Определение направления',hint:'Берётся лучший бросок. В течение суток учитывайте +1 обстоятельства только при той же цели путешествия или преследования.'})),
  'lucky-rabbits-foot':[{statistic:'reflex',action:'',title:'Повторный спасбросок Рефлекса',hint:'Сравните с прежней КС. При повторном провале можете пройти расстояние до своей Скорости.'}],
  'travelers-fulu':[{statistic:'survival',action:'sense-direction',title:'Определение направления',hint:'Считайте, что у вас есть компас. Повысьте степень успеха на одну, для мастера Выживания — на две.'}],
  'reflected-moonlight-fulu':(['fortitude','reflex','will'] as const).map((statistic,i)=>({statistic,action:'',title:'Перебросить · '+['Стойкость','Рефлекс','Воля'][i],hint:'Только против смерти или пустоты. Возьмите лучший из этого и исходного бросков. При новом критическом успехе отразите эффект на создателя, заменив пустоту жизненностью.'})),
  'venomous-cure-fulu':[{statistic:'fortitude',action:'',title:'Стойкость против введённого яда',value:2,type:'status',hint:'Замените этим броском исходную проверку Стойкости против введённого яда. Сравните с его КС.'}],
  'crying-angel-pendant':[{statistic:'medicine',action:'administer-first-aid',title:'Первая помощь',value:1,hint:'При успехе стабилизация возвращает 1 ОЗ или останавливает кровотечение, в зависимости от выбранного действия.'}],
  'ensnaring-disk':[{statistic:'athletics',action:'disarm',title:'Разоружение после блока',value:2,hint:'Сравните с КС Рефлекса атакующего. Критический провал считается провалом.'}],
  'mesmerizing-opal':[{statistic:'deception',action:'feint',title:'Финт',hint:'Сравните с КС Восприятия. Успех считается критическим.'}],
  'monkey-pin':[{statistic:'athletics',action:'climb',title:'Карабкаться',value:1,hint:'При успехе можно карабкаться на полную скорость до конца хода. Критический провал считается провалом.'}],
  'onyx-panther':[{statistic:'stealth',action:'sneak',title:'Красться',value:1,hint:'Двигайтесь на полную скорость. Сравните с КС Восприятия наблюдателей.'}],
  'matchmaker-fulu':[{statistic:'diplomacy',action:'make-an-impression',title:'Произвести впечатление',value:2,type:'status',hint:'Сравните с КС Воли. Критический провал считается провалом.'}],
  'singing-muse':[{statistic:'performance',action:'perform',title:'Выступление',hint:'Успех при этой проверке Выступления считается критическим.'}],
  'conrasu-coin-arbiter':[2,3].map(value=>({statistic:'diplomacy',action:'make-an-impression',title:value===3?'Впечатлить эона':'Произвести впечатление',value,type:'circumstance',hint:'Сравните с КС Воли. Повышенный бонус действует только на эонов.'})),
};
for(const greater of [false,true]){
  const suffix=greater?'-greater':'';
  gearChecks['binding-coil'+suffix]=[{statistic:'athletics',action:'grapple',title:'Захват после ранения',hint:'Сравните с КС Стойкости. При захвате можно двигаться, не удаляясь от цели. КС высвобождения '+(greater?30:20)+'.'}];
  gearChecks['grim-trophy'+suffix]=[{statistic:'intimidation',action:'demoralize',title:'Деморализация',hint:'Сравните один результат с КС Воли каждой цели. Максимум целей — '+(greater?3:2)+'.'}];
  gearChecks['reflecting-shard'+suffix]=[{statistic:'athletics',action:'counteract',title:'Отражение поднятым щитом',hint:'Сравните с КС заклинания. Ранг противодействия '+(greater?'9.':'7. Только против заклинаний не выше 5-го ранга.')}];
}
for(const [grade,value,hp] of [['amateur',1,2],['professional',2,10],['renowned',3,18]] as const){
  gearChecks['champions-laurels-'+grade]=['athletics','acrobatics'].map(statistic=>({statistic,action:'',title:statistic==='athletics'?'Атлетика':'Акробатика',value,type:'status',hint:'Нужна поддержка зрителей. При критическом успехе выдайте '+hp+' временных ОЗ на 1 минуту.'}));
}
// Дополнительные проверки и подсказки для талисманов, масел и фулу .
gearChecks['savior-spike']=[{statistic:'acrobatics',action:'arrest-a-fall',title:'Смягчить падение',value:2,type:'circumstance',hint:'Успех повышает степень успеха на одну ступень (до критического успеха).'}];
gearChecks['jade-cat']=[{statistic:'acrobatics',action:'balance',title:'Удержать равновесие',hint:'При падении считайте высоту на 20 футов меньше; при проверке Равновесия успех считается критическим, критический провал — обычным провалом.'}];
gearChecks['shrieking-skull']=[{statistic:'intimidation',action:'demoralize',title:'Запугивание при выстреле',hint:'При попадании запугайте цель и врагов в пределах 30 футов от неё (сравните один результат с КС Воли каждого).'}];
gearChecks['admonishing-band']=[{statistic:'intimidation',action:'demoralize',title:'Повторная деморализация',hint:'Выстрелите и повторите Деморализацию по цели, даже если она временно невосприимчива.'}];
gearChecks['eye-of-enlightenment']=[{statistic:'arcana',action:'recall-knowledge',title:'Вспомнить знания о цели',hint:'После попадания вспомните знания о поражённом существе; критический провал считается обычным провалом.'}];
gearChecks['sages-bloom']=['nature','arcana','religion'].map(statistic=>({statistic,action:'recall-knowledge',title:'Знания · '+(statistic==='nature'?'Природа':statistic==='arcana'?'Аркана':'Религия'),hint:'При проверке Природы критический провал считается обычным провалом.'}));
gearChecks['wooden-nickel']=[{statistic:'deception',action:'impersonate',title:'Маскировка предмета (КС Обмана)',hint:'На 10 минут предмет ≤ 2 массы выглядит иначе. Наблюдатели сравнивают Восприятие с вашим КС Обмана.'}];
gearChecks['emergency-disguise']=[{statistic:'deception',action:'impersonate',title:'Экстренная маскировка',hint:'Быстрая маскировка одежды/облика; наблюдатели сравнивают Восприятие с вашим КС Обмана.'}];
gearChecks['oily-button']=[{statistic:'athletics',action:'disarm',title:'Разоружение',hint:'При успехе превращает результат в критический успех (оружие выбито на землю).'}];
gearChecks['slippery-ribbon']=[{statistic:'acrobatics',action:'tumble-through',title:'Кувырок сквозь врага',hint:'Завершите выход из клетки врага, даже если не хватило Скорости.'}];
gearChecks['gorums-tear']=[{statistic:'intimidation',action:'',title:'Слеза Горума · бросок атаки с удачей',fortune:true,hint:'Применяется к атаке прикреплённым оружием: перебросьте атаку и возьмите лучший результат. До конца хода враг видит вашу уязвимость.'}];
gearChecks['ladys-blessing-oil']=[{statistic:'medicine',action:'administer-first-aid',title:'Стабилизация (Первая помощь)',hint:'Улучшает степень успеха при стабилизации существа при смерти (успех → критический успех).'}];
gearChecks['undead-detection-dye']=[{statistic:'deception',action:'impersonate',title:'Тайная проверка нежити (КС 20)',hint:'Если нежить скрывала следы, сравните результат с КС 20. Цвет: красный — вампир, оранжевый — умертвие, жёлтый — мумия, зелёный — призрак, синий — упырь, чёрный — лич, серый — неразумная, белый — прочая.'}];
gearChecks['possums-play']=[{statistic:'deception',action:'impersonate',title:'Притвориться мёртвым',hint:'Удар считается несмертельным, вы падаете ничком. Наблюдатели сравнивают Восприятие с этим результатом (порог зависит от ступени талисмана).'}];
gearChecks['possums-play-greater']=gearChecks['possums-play'];
gearChecks['possums-play-major']=gearChecks['possums-play'];
gearChecks['hungering-maw']=[{statistic:'will',action:'',title:'Воля против вселения',hint:'При успехе сущность удерживается внутри; в конце хода она повторяет спасбросок Воли.'}];
gearChecks['beckoning-cat-amulet']=[{statistic:'reflex',action:'',title:'Рефлекс союзников (в 30 фт)',hint:'При перебросе Рефлекса союзники в пределах 30 футов от того же источника тоже могут перебросить и взять лучший результат.'}];
gearChecks['ixamès-eye']=[{statistic:'perception',action:'seek',title:'Поиск скрытых существ',hint:'Снимает сокрытие скрывшихся целей в зоне обзора.'}];
gearChecks['hunters-bane']=[{statistic:'survival',action:'track',title:'Обнаружение нападавшего',hint:'Указывает направление на спрятавшегося или необнаруженного врага (не действует сквозь свинец).'}];
gearChecks['poracha-fulu']=[{statistic:'fortitude',action:'',title:'Чистая проверка против продолжительного урона',hint:'При срабатывании можно отказаться от расхода. При успехе прекращает продолжительный урон.'}];
gearChecks['animal-turning-fulu']=[{statistic:'nature',action:'',title:'Изгнание животного',hint:'При попадании животного снижает степень успеха атаки и скрывает вас при промахе.'}];
gearChecks['inventors-fulu']=[{statistic:'crafting',action:'',title:'Возврат изобретения в строй',hint:'При критическом провале нестабильного действия позволяет снова пользоваться изобретением через минуту.'}];
gearChecks['sentry-fulu']=[{statistic:'perception',action:'',title:'Фулу-страж · пробуждение спящих (КС 15)',hint:'Область 20 футов, КС Восприятия стража — 20. Спящие союзники пробуждаются при Восприятии против КС 15.'}];
gearChecks['ghostshot-wrapping']=[{statistic:'stealth',action:'hide',title:'Сохранить скрытность после выстрела',hint:'После дальней атаки из укрытия проверьте Скрытность, чтобы остаться спрятанным.'}];
gearChecks['lion-claw']=[{statistic:'stealth',action:'sneak',title:'Подкрасться до удара',hint:'Сохраняет незаметность вплоть до завершения удара.'}];
gearChecks['emerald-grasshopper']=[{statistic:'athletics',action:'high-jump',title:'Прыжок в высоту (до 40 фт)',hint:'Сверьте точку старта, подъём и место приземления.'}];
gearChecks['emerald-grasshopper-greater']=[{statistic:'athletics',action:'high-jump',title:'Прыжок в высоту (до 100 фт)',hint:'Сверьте точку старта, подъём и место приземления.'}];

function counteractRoll(slug:string):ActivationRollSpec|null{
  const check=itemCounteracts[slug];
  if(!check)return null;
  const [modifier,rank,hint]=check;
  return {kind:'damage',damageType:'untyped',formula:'1d20+'+modifier,
    checkHint:'Противодействие '+(rank?rank+'-го ранга ':'')+hint+'. Сверьте с КС и рангом эффекта. Для каждого дополнительного эффекта нужен отдельный бросок.'};
}

function extractActivationRoll(item: Any, block: string, slug: string): ActivationRollSpec | null {
  const lowerSlug = slug.toLowerCase();
  const category = String(item?.system?.category ?? '');
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  const fullHtml = `${block}\n${String(item?.system?.description?.value ?? '')}`;

  if (lowerSlug==='elixir-of-rejuvenation' || lowerSlug.includes('celestial-peach') && /(?:полн[а-яё]*\s+восстанавл|full\s+(?:hit\s+points|hp))/i.test(fullHtml)) {
    return { formula: '1', kind: 'healing', damageType: 'vitality', fullRestore: true };
  }

  // @Damage[...] внутри блока активации.
  const dmgMatch = /@Damage\[((?:[^\[\]]|\[[^\[\]]*\])+)\]/i.exec(block);
  if (dmgMatch) {
    const exprPart = dmgMatch[1]!.split('|')[0]!.trim();
    const tags = [...exprPart.matchAll(/\[([^\]]+)\]/g)].flatMap((m) =>
      m[1]!.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    );
    const formula = exprPart.replace(/\[[^\]]+\]/g, '').replace(/^\((.+)\)$/, '$1').trim();
    if (formula && /[0-9d]/i.test(formula)) {
      const isHealing =
        tags.includes('healing') ||
        (traits.includes('healing') && !lowerSlug.includes('numbing-tonic') && !lowerSlug.includes('soothing-tonic'));
      if (isHealing) {
        return { formula, kind: 'healing', damageType: 'vitality' };
      }
      if (!tags.includes('persistent') && category !== 'poison' && category !== 'snare') {
        const typeTag = tags.find((t) => !['healing', 'splash', 'precision'].includes(t)) ?? 'untyped';
        return { formula, kind: 'damage', damageType: typeTag };
      }
    }
  }

  // item.system.damage у расходуемых предметов (зелья лечения, эликсиры жизни и т.д.).
  const sysDmg = item?.system?.damage;
  if (
    item?.type === 'consumable' &&
    !['snare', 'ammunition', 'poison'].includes(category) &&
    sysDmg &&
    typeof sysDmg.formula === 'string' &&
    sysDmg.formula.trim() &&
    !lowerSlug.includes('numbing-tonic') &&
    !lowerSlug.includes('soothing-tonic')
  ) {
    const dmgType = String(sysDmg.damageType ?? sysDmg.type ?? 'untyped').toLowerCase();
    const isHealing =
      String(sysDmg.kind ?? '').toLowerCase() === 'healing' ||
      dmgType === 'healing' ||
      traits.includes('healing') ||
      /elixir-of-life|healing-potion|godsblood|poultice|salve|восстанавл|лечит|исцел|regain|heal/i.test(`${lowerSlug} ${plainText(fullHtml)}`);
    if (isHealing) {
      return { formula: sysDmg.formula.trim(), kind: 'healing', damageType: 'vitality' };
    }
    return { formula: sysDmg.formula.trim(), kind: 'damage', damageType: dmgType || 'untyped' };
  }

  return null;
}

function resolveSyntheticBuffEffect(item: Any, block: string, slug: string): SyntheticEffectSpec | null {
  const cleanSlug = slug.trim().toLowerCase();
  const baseSlug = cleanSlug.replace(/-(?:minor|lesser|moderate|greater|major|true)$/, '');
  const itemLevel = Number(item?.level ?? item?.system?.level?.value ?? 1) || 1;
  const img = typeof item?.img === 'string' && item.img ? item.img : null;

  if (baseSlug === 'potion-of-resistance') {
    const val = cleanSlug.includes('greater') ? 15 : cleanSlug.includes('moderate') ? 10 : 5;
    return {
      name: `Эффект: ${String(item?.name ?? 'Зелье сопротивления')}`,
      img,
      slug: `lodge-effect-${cleanSlug}`,
      level: itemLevel,
      duration: { value: 1, unit: 'hours' },
      description: String(item?.system?.description?.value ?? block),
      rules: [
        {
          key: 'ChoiceSet',
          prompt: 'Выберите тип сопротивления энергии',
          flag: 'resistanceType',
          choices: [
            { value: 'acid', label: 'Кислота' },
            { value: 'cold', label: 'Холод' },
            { value: 'electricity', label: 'Электричество' },
            { value: 'fire', label: 'Огонь' },
            { value: 'sonic', label: 'Звук' },
          ],
        },
        {
          key: 'Resistance',
          type: '{item|flags.pf2e.rulesSelections.resistanceType}',
          value: val,
        },
      ],
    };
  }

  const category = String(item?.system?.category ?? '');
  if (item?.type !== 'consumable' || !['potion', 'elixir', 'mutagen', 'oil'].includes(category)) return null;
  const duration = parseEffectDurationText(block) ?? parseEffectDurationText(String(item?.system?.description?.value ?? ''));
  if (!duration) return null;

  const rules: Json[] = [];
  const seenCond = new Set<string>();
  const condRe = /@UUID\[(Compendium\.[\w-]+\.conditionitems\.Item\.[^\]]+)\]/gi;
  for (const m of block.matchAll(condRe)) {
    const uuid = m[1]!;
    const idx = m.index ?? 0;
    const before = plainText(block.slice(Math.max(0, idx - 80), idx));
    if (/(?:против|от\s|снят|убира|уменьш|иммун|болезн|яд|against|remove|protect|immune)/i.test(before)) continue;
    if (seenCond.has(uuid)) continue;
    seenCond.add(uuid);
    rules.push({ key: 'GrantItem', uuid, inMemoryOnly: true });
  }

  return {
    name: `Эффект: ${String(item?.name ?? 'Предмет')}`,
    img,
    slug: `lodge-effect-${cleanSlug || String(item?.id ?? 'item')}`,
    level: itemLevel,
    duration,
    description: block,
    rules,
  };
}

export function parseEffectDurationText(text: string): ActivationDuration | null {
  const clean = plainText(text);
  if (/(?:daily preparations|ежедневн\w*\s+подготовк)/i.test(clean)) return { value: 1, unit: 'days' };
  const m =
    /(\d+)\s*(rounds?|рнд\.?|рд\.?|раунд(?:а|ов)?|minutes?|min\.?|минут[аыу]?|мин\.?|hours?|hrs?\.?|час(?:а|ов)?|ч\.?|days?|дн\.?|д(?:ень|ня|ней)|сут(?:ки|ок)?)/i.exec(
      clean,
    );
  if (!m) return null;
  const value = Math.max(1, Number(m[1]));
  const unitRaw = m[2]!.toLowerCase();
  if (/^(?:round|рнд|рд|раунд)/.test(unitRaw)) return { value, unit: 'rounds' };
  if (/^(?:min|мин)/.test(unitRaw)) return { value, unit: 'minutes' };
  if (/^(?:h|ч)/.test(unitRaw)) return { value, unit: 'hours' };
  return { value, unit: 'days' };
}

function resolveSpellActivationEffect(
  item: Any,
  block: string,
  spell: { uuid: string; rank: number } | null,
  isRune: boolean,
): { effectUuid: string | null; durationOverride: ActivationDuration | null; syntheticEffect: SyntheticEffectSpec | null } {
  if (!spell) return { effectUuid: null, durationOverride: null, syntheticEffect: null };
  const spellDoc = G.fromUuidSync?.(spell.uuid);
  if (!spellDoc) return { effectUuid: null, durationOverride: null, syntheticEffect: null };

  const hasSave = Boolean(spellDoc.system?.defense?.save?.statistic);
  const traits: string[] = Array.isArray(spellDoc.system?.traits?.value) ? spellDoc.system.traits.value : [];
  const isAttack = traits.includes('attack');
  const hasDamage = Object.keys(spellDoc.system?.damage ?? {}).length > 0;
  if (hasSave || isAttack || hasDamage) {
    return { effectUuid: null, durationOverride: null, syntheticEffect: null };
  }

  const intentText = `${item.name ?? ''} ${block}`;
  const isBuffIntent =
    item.type === 'consumable' ||
    isRune ||
    /(?:gain(?:s|ing)?\s+the\s+effects?\s+of|получа(?:ете|ет|я)\s+эффект|вы\s+становитесь\s+невидим|become\s+invisible|cast\s+[^.]*\bon\s+you)/i.test(
      intentText,
    );
  if (!isBuffIntent) return { effectUuid: null, durationOverride: null, syntheticEffect: null };

  const blockDuration = parseEffectDurationText(block);
  const spellHtml = String(spellDoc.system?.description?.value ?? '');
  const spellEffectUuid = parseEffectFromBlock(spellHtml);
  if (spellEffectUuid) {
    return { effectUuid: spellEffectUuid, durationOverride: blockDuration, syntheticEffect: null };
  }

  const spellSlug = String(spellDoc.slug ?? spellDoc.system?.slug ?? '');
  const duration =
    blockDuration ??
    ((spellSlug === 'invisibility' || spellSlug === 'shared-invisibility') && spell.rank >= 4
      ? { value: 1, unit: 'minutes' as const }
      : parseEffectDurationText(String(spellDoc.system?.duration?.value ?? '')));

  if (!duration) return { effectUuid: null, durationOverride: null, syntheticEffect: null };

  const rules: Json[] = [];
  if (spellSlug === 'invisibility' || spellSlug === 'shared-invisibility') {
    rules.push({
      key: 'GrantItem',
      uuid: INVISIBLE_CONDITION_UUID,
      inMemoryOnly: true,
    });
  }

  return {
    effectUuid: null,
    durationOverride: null,
    syntheticEffect: {
      name: `Эффект: ${String(item.name ?? spellDoc.name)}`,
      img: (typeof item.img === 'string' && item.img ? item.img : null) ?? (typeof spellDoc.img === 'string' ? spellDoc.img : null),
      slug: `lodge-activation-${spellSlug || 'spell'}-${String(item.slug ?? item.id ?? 'item')}`,
      level: spell.rank,
      duration,
      description: spellHtml,
      rules,
    },
  };
}

function parseDurationFollowing(tail: string): ActivationConditionDuration | null {
  // Обрезаем до конца текущего фрагмента, чтобы длительность следующего состояния не прилипла к предыдущему.
  const clause = plainText(tail).split(/(?:\.|;|\b(?:and|или|и)\b|,\s*(?:и|а\s+также|или|and))/i)[0] ?? '';
  if (!clause.trim()) return null;
  if (/(?:until\s+the\s+end\s+of\s+your\s+next\s+turn|до\s+конца\s+вашего\s+следующего\s+хода)/i.test(clause)) {
    return { value: 1, unit: 'rounds', expiry: 'turn-end', expiryOwner: 'origin' } as ActivationConditionDuration;
  }
  if (/(?:until\s+the\s+end\s+of\s+(?:its|the\s+target['’]?s|their)\s+next\s+turn|до\s+конца\s+(?:своего|его|её|их)\s+следующего\s+хода)/i.test(clause)) {
    return { value: 1, unit: 'rounds', expiry: 'turn-end', expiryOwner: 'target' } as ActivationConditionDuration;
  }
  if (/(?:until\s+the\s+start\s+of\s+your\s+next\s+turn|до\s+начала\s+вашего\s+следующего\s+хода)/i.test(clause)) {
    return { value: 1, unit: 'rounds', expiry: 'turn-start', expiryOwner: 'origin' } as ActivationConditionDuration;
  }
  if (/(?:until\s+the\s+start\s+of\s+(?:its|the\s+target['’]?s|their)\s+next\s+turn|до\s+начала\s+(?:своего|его|её|их)\s+следующего\s+хода)/i.test(clause)) {
    return { value: 1, unit: 'rounds', expiry: 'turn-start', expiryOwner: 'target' } as ActivationConditionDuration;
  }
  if (/(?:until\s+the\s+end\s+of\s+(?:its|the\s+target['’]?s|your|their)\s+(?:current\s+)?turn|до\s+конца\s+(?:своего|его|её|их|вашего)\s+(?:текущего\s+)?хода)/i.test(clause)) {
    return { value: 0, unit: 'rounds', expiry: 'turn-end' };
  }
  const m =
    /(?:for|на|в\s+течение)?\s*(\d+)\s*(rounds?|рнд\.?|рд\.?|раунд(?:а|ов)?|minutes?|min\.?|минут[аыу]?|мин\.?|hours?|hrs?\.?|час(?:а|ов)?|ч\.?|days?|дн\.?|д(?:ень|ня|ней)|сут(?:ки|ок)?)/i.exec(
      clause,
    );
  if (!m) return null;
  const value = Math.max(1, Number(m[1]));
  const unitRaw = m[2]!.toLowerCase();
  if (/^(?:round|рнд|рд|раунд)/.test(unitRaw)) return { value, unit: 'rounds', expiry: 'turn-start' };
  if (/^(?:min|мин)/.test(unitRaw)) return { value, unit: 'minutes', expiry: 'turn-start' };
  if (/^(?:h|ч)/.test(unitRaw)) return { value, unit: 'hours', expiry: 'turn-start' };
  return { value, unit: 'days', expiry: 'turn-start' };
}

function isMaxCapContext(beforeRaw: string): boolean {
  const before = plainText(
    beforeRaw
      .replace(/@(?:UUID|Condition)\[[^\]]+\]\{([^}]*)\}/gi, '$1')
      .replace(/@Condition\[([^\]|]+)(?:\|[^\]]*)?\]/gi, '$1'),
  ).slice(-140);
  const tail = (before.split(/[.!?;\n]/).pop() ?? before).trim();
  return /(?:to\s+a\s+maximum\s+of|maximum\s+of|maximum|up\s+to(?:\s+a\s+maximum\s+of)?|max(?:\s+of)?|до\s+максимума(?:\s+в)?|до\s+макс\.?|максимум(?:\s+до)?|вплоть\s+до)(?:\s+[a-zа-яё-]+\s+\d{1,2}\s*(?:,\s*(?:and|и)|,|\s+and|\s+и))*$/i.test(
    tail,
  );
}

function isIncreaseClauseContext(beforeRaw: string): boolean {
  const before = plainText(
    beforeRaw
      .replace(/@(?:UUID|Condition)\[[^\]]+\]\{([^}]*)\}/gi, '$1')
      .replace(/@Condition\[([^\]|]+)(?:\|[^\]]*)?\]/gi, '$1'),
  ).slice(-120);
  const tail = before.split(/[.!?;\n]/).pop() ?? before;
  return /(?:increases?\s+(?:the\s+|its\s+)?|увеличива[а-яё]*\s+(?:значение\s+)?|повыша[а-яё]*\s+(?:значение\s+)?)$/i.test(
    tail.trim(),
  );
}

function isThresholdCheckClauseContext(beforeRaw: string): boolean {
  const before = plainText(
    beforeRaw
      .replace(/@(?:UUID|Condition)\[[^\]]+\]\{([^}]*)\}/gi, '$1')
      .replace(/@Condition\[([^\]|]+)(?:\|[^\]]*)?\]/gi, '$1'),
  ).slice(-160);
  const tail = (before.split(/[.!?;\n]/).pop() ?? before).trim();
  // «while doomed 3», «reaches Enfeebled 3», «if a creature becomes clumsy 4, drained 4, and enfeebled 4 ... it dies» — это проверка порога, а не стартовое значение!
  return /\b(?:while|when(?:\s+[^,]{0,30}(?:reach(?:es)?|becomes?|is|are|would\s+make\s+[^,]{0,30}))?|if\s+[^,]{0,60}(?:reach(?:es)?|already|is|are|becomes?|would\s+make\s+[^,]{0,30})|reach(?:es)?|already|пока|когда\s+[^,]{0,40}(?:достига[а-яё]*|становит)|если\s+[^,]{0,60}(?:достига[а-яё]*|уже|становит|делает\s+[^,]{0,30}))(?:\s+(?:[a-zа-яё0-9\s,-]{0,80}(?:and|и|,)))?$/i.test(
    tail,
  );
}

function isNegatedConditionContext(beforeRaw: string): boolean {
  const before = plainText(beforeRaw).slice(-90);
  // Берём только хвост текущего предложения (после последней точки/точки с запятой).
  const tail = before.split(/[.!?;\n]/).pop() ?? before;
  return /(?:законч[а-яё]*|прекрат[а-яё]*|снять|снима[а-яё]*|избав[а-яё]*|уменьш[а-яё]*|убра[а-яё]*|убира[а-яё]*|протирай|против|от\s+состоян|иммун[а-яё]*|невредим[а-яё]*|end\s+(?:the|this|its)?|remove|cure|reduce|recover\s+from|unaffected|immune|against|not\s+(?:become|be|get)|не\s+(?:становит|получа|имеет))/i.test(
    tail,
  );
}

export function detectStackingMetaForSlug(plainHtml: string, slug: string): ActivationConditionStacking | null {
  const ruNames: Record<string, string[]> = {
    stupefied: ['одурманен[а-яё]*', 'stupefied'],
    enfeebled: ['ослаблен[а-яё]*', 'enfeebled'],
    clumsy: ['неуклюж[а-яё]*', 'clumsy'],
    drained: ['истощ[её]н[а-яё]*', 'drained'],
    frightened: ['испуган[а-яё]*', 'напуган[а-яё]*', 'frightened'],
    sickened: ['тошнот[а-яё]*', 'болезнен[а-яё]*', 'sickened'],
    slowed: ['замедлен[а-яё]*', 'slowed'],
    stunned: ['ошеломл[её]н[а-яё]*', 'stunned'],
    doomed: ['обреч[её]н[а-яё]*', 'doomed'],
    wounded: ['ранен[а-яё]*', 'wounded'],
  };
  const aliases = ruNames[slug] ?? [slug.replace(/-/g, '[\\s-]')];
  const alt = `(?:${aliases.join('|')})`;

  let max: number | null = null;
  // Поддержка списков: «to a maximum of doomed 3 and drained 3», «to a maximum of clumsy 4, drained 4, and enfeebled 4».
  const maxRe = new RegExp(
    `(?:to\\s+a\\s+maximum\\s+of|maximum\\s+of|maximum|up\\s+to(?:\\s+a\\s+maximum\\s+of)?|до\\s+максимума(?:\\s+в)?|максимум(?:\\s+до)?|вплоть\\s+до)\\s+(?:[a-zа-яё-]+\\s+\\d{1,2}\\s*(?:,\\s*(?:and\\s+|и\\s+)?|\\s+and\\s+|\\s+и\\s+))*${alt}\\s*(\\d{1,2})\\b`,
    'i',
  );
  const maxM = maxRe.exec(plainHtml);
  if (maxM) {
    max = Number(maxM[1]);
  } else {
    // Формат «одурманен 4» / «drained condition to a maximum of 4»
    const altMaxRe = new RegExp(`${alt}[^.]{0,120}(?:to\\s+a\\s+maximum\\s+of|до\\s+максимума(?:\\s+в)?)\\s*(?:value\\s+of\\s+)?(\\d{1,2})\\b`, 'i');
    const altM = altMaxRe.exec(plainHtml);
    if (altM) max = Number(altM[1]);
  }

  let increment = 1;
  const incRe = new RegExp(
    `(?:increases?\\s+(?:the\\s+|its\\s+|each\\s+of\\s+these\\s+conditions\\s+|these\\s+conditions\\s+)?(?:${alt}\\s+)?(?:value\\s+)?by|увеличива[а-яё]*\\s+(?:значение\\s+)?(?:кажд[а-яё]*\\s+из\\s+этих\\s+состоян[а-яё]*\\s+|этих\\s+состоян[а-яё]*\\s+)?(?:${alt}\\s+)?на)\\s*(\\d{1,2})\\b`,
    'i',
  );
  const incM = incRe.exec(plainHtml);
  if (incM) increment = Math.max(1, Number(incM[1]));

  const hasStackCue =
    max !== null ||
    incM !== null ||
    new RegExp(`(?:increases?\\s+(?:the\\s+|its\\s+)?${alt}\\s+value|увеличива[а-яё]*\\s+значение\\s+${alt})`, 'i').test(plainHtml);

  if (!hasStackCue) return null;
  const resetDurationOnRepeat = /(?:resets?\s+(?:the\s+)?duration(?:\s+to)?|восстанавлива[а-яё]*\s+продолжительность|обновля[а-яё]*\s+(?:длительность|продолжительность)|сбрасыва[а-яё]*\s+длительность)/i.test(
    plainHtml,
  );
  return {
    increment,
    max: max !== null && max >= 1 ? max : 4,
    ...(resetDurationOnRepeat ? { resetDurationOnRepeat: true } : {}),
  };
}

function parseConditionValue(labelOrTail: string): number | null {
  const m = /^\s*(?:\}\s*)?(\d{1,2})\b/.exec(labelOrTail);
  if (m) {
    const v = Number(m[1]);
    if (v >= 1 && v <= 10) return v;
  }
  return null;
}

export function extractConditionsFromHtml(html: string): ActivationConditionEffect[] {
  if (!html.trim()) return [];
  const plainFull = plainText(
    html
      .replace(/@(?:UUID|Condition)\[[^\]]+\]\{([^}]*)\}/gi, '$1')
      .replace(/@Condition\[([^\]|]+)(?:\|[^\]]*)?\]/gi, '$1'),
  );
  const found: { pos: number; slug: string; value: number | null; duration: ActivationConditionDuration | null; isCapOrInc: boolean }[] = [];
  const usedRanges: [number, number][] = [];
  const overlaps = (start: number, end: number): boolean => usedRanges.some(([a, b]) => start < b && end > a);

  // 1. @UUID[Compendium...conditionitems.Item.<id>]{...}
  const uuidRe = /@UUID\[Compendium\.[\w-]+\.conditionitems\.Item\.([^\]]+)\](?:\{([^}]*)\})?/gi;
  for (const m of html.matchAll(uuidRe)) {
    const start = m.index ?? 0;
    const end = start + m[0]!.length;
    usedRanges.push([start, end]);
    const id = m[1]!.trim();
    const label = m[2] ?? '';
    const slug = CONDITION_ID_TO_SLUG[id] ?? String(G.fromUuidSync?.(`Compendium.pf2e.conditionitems.Item.${id}`)?.slug ?? '').toLowerCase();
    if (!slug) continue;
    const beforeSlice = html.slice(Math.max(0, start - 140), start);
    if (isNegatedConditionContext(beforeSlice)) continue;
    const isCapOrInc = isMaxCapContext(beforeSlice) || isIncreaseClauseContext(beforeSlice) || isThresholdCheckClauseContext(beforeSlice);
    const tail = html.slice(end, Math.min(html.length, end + 160));
    let val: number | null = null;
    if (VALUED_CONDITIONS.has(slug)) {
      const labelNum = /\b(\d{1,2})\b/.exec(label);
      val = labelNum ? Number(labelNum[1]) : parseConditionValue(tail) ?? 1;
    }
    const duration = parseDurationFollowing(tail);
    found.push({ pos: start, slug, value: val, duration, isCapOrInc });
  }

  // 2. @Condition[Slug|...]{...}
  const condTagRe = /@Condition\[([^\]|]+)(?:\|([^\]]*))?\](?:\{([^}]*)\})?/gi;
  for (const m of html.matchAll(condTagRe)) {
    const start = m.index ?? 0;
    const end = start + m[0]!.length;
    if (overlaps(start, end)) continue;
    usedRanges.push([start, end]);
    const slug = m[1]!.trim().toLowerCase().replace(/\s+/g, '-');
    const opts = m[2] ?? '';
    const label = m[3] ?? '';
    const beforeSlice = html.slice(Math.max(0, start - 140), start);
    if (isNegatedConditionContext(beforeSlice)) continue;
    const isCapOrInc = isMaxCapContext(beforeSlice) || isIncreaseClauseContext(beforeSlice) || isThresholdCheckClauseContext(beforeSlice);
    const tail = html.slice(end, Math.min(html.length, end + 160));
    let val: number | null = null;
    if (VALUED_CONDITIONS.has(slug)) {
      const optVal = /value:(\d{1,2})/i.exec(opts);
      const labelNum = /\b(\d{1,2})\b/.exec(label);
      val = optVal ? Number(optVal[1]) : labelNum ? Number(labelNum[1]) : parseConditionValue(tail) ?? 1;
    }
    const duration = parseDurationFollowing(tail);
    found.push({ pos: start, slug, value: val, duration, isCapOrInc });
  }

  // 3. Обычные слова состояний в тексте (вне уже разобранных тегов @UUID/@Condition/@Check/@Trait/@Template).
  const stripped = html
    .replace(/@(?:UUID|Condition|Check|Trait|Template|Damage|Glyph)\[[^\]]*\](?:\{[^}]*\})?/gi, (s) => ' '.repeat(s.length))
    .replace(/<[^>]+>/g, (s) => ' '.repeat(s.length));

  for (const { slug, re } of CONDITION_WORD_PATTERNS) {
    re.lastIndex = 0;
    for (const m of stripped.matchAll(re)) {
      const rawStart = m.index ?? 0;
      const start = rawStart + (m[0]!.length - m[0]!.trimStart().length);
      const end = rawStart + m[0]!.length;
      if (overlaps(start, end)) continue;
      const beforeSlice = html.slice(Math.max(0, start - 140), start);
      if (isNegatedConditionContext(beforeSlice)) continue;
      usedRanges.push([start, end]);
      const isCapOrInc = isMaxCapContext(beforeSlice) || isIncreaseClauseContext(beforeSlice) || isThresholdCheckClauseContext(beforeSlice);
      const tail = html.slice(end, Math.min(html.length, end + 160));
      const val = VALUED_CONDITIONS.has(slug) ? (parseConditionValue(tail) ?? 1) : null;
      const duration = parseDurationFollowing(tail);
      found.push({ pos: start, slug, value: val, duration, isCapOrInc });
    }
  }

  found.sort((a, b) => a.pos - b.pos);
  // Дедупликация по slug: НЕ позволяем упоминанию «максимум X» или «увеличивается на N» перезаписывать начальное значение!
  const dedup: ActivationConditionEffect[] = [];
  const bySlug = new Map<string, ActivationConditionEffect>();
  for (const entry of found) {
    if (entry.isCapOrInc && bySlug.has(entry.slug)) continue;
    const existing = bySlug.get(entry.slug);
    if (!existing) {
      if (entry.isCapOrInc) continue;
      const stacking = VALUED_CONDITIONS.has(entry.slug) ? detectStackingMetaForSlug(plainFull, entry.slug) : null;
      const next: ActivationConditionEffect = {
        slug: entry.slug,
        ...(entry.value !== null ? { value: entry.value } : {}),
        ...(entry.duration ? { duration: entry.duration } : {}),
        ...(stacking ? { stacking } : {}),
      };
      bySlug.set(entry.slug, next);
      dedup.push(next);
    } else {
      if (!existing.duration && entry.duration) existing.duration = entry.duration;
      if (entry.value !== null && !entry.isCapOrInc && (existing.value ?? 0) < entry.value) existing.value = entry.value;
    }
  }
  return dedup;
}

export function extractTierEffectUuids(html: string): string[] {
  const out: string[] = [];
  const re = new RegExp(EFFECT_LINK.source, 'gi');
  for (const m of html.matchAll(re)) {
    const uuid = G.fromUuidSync?.(m[1]!)?.uuid ?? m[1]!;
    if (uuid && !out.includes(uuid)) out.push(uuid);
  }
  return out;
}

const OUTCOME_HEADING_RE =
  /<p>\s*<strong>\s*(Критический\s+успех|Critical\s+Success|Успех|Success|Критический\s+провал|Critical\s+Failure|Провал|Failure)\s*:?\s*<\/strong>/gi;

function mapOutcomeHeading(raw: string): SaveOutcomeKey {
  const lower = raw.toLowerCase();
  if (lower.includes('критическ') && lower.includes('успех')) return 'criticalSuccess';
  if (lower.includes('critical') && lower.includes('success')) return 'criticalSuccess';
  if (lower.includes('критическ') && lower.includes('провал')) return 'criticalFailure';
  if (lower.includes('critical') && lower.includes('failure')) return 'criticalFailure';
  if (lower.includes('успех') || lower.includes('success')) return 'success';
  return 'failure';
}

function parseActivationSave(block: string): { save: ActivationSaveSpec; preCheckHtml: string } | null {
  const checkRe = /@Check\[(?:type:)?(fortitude|reflex|will)\|([^\]]+)\]/i;
  const match = checkRe.exec(block);
  if (!match) return null;
  const statistic = match[1]!.toLowerCase() as 'fortitude' | 'reflex' | 'will';
  const params = match[2]!;
  const dcMatch = /\bdc:(\d+)/i.exec(params);
  if (!dcMatch) return null;
  const dc = Math.trunc(Number(dcMatch[1]));
  if (!Number.isFinite(dc) || dc <= 0) return null;

  const checkIdx = match.index ?? 0;
  const preCheckHtml = block.slice(0, checkIdx);
  const postCheckHtml = block.slice(checkIdx + match[0]!.length);
  const basic =
    /\bbasic\b/i.test(params) ||
    /(?:прост(?:ой|ого|ым)\s+спасброс|basic\s+(?:fortitude|reflex|will)?\s*save)/i.test(plainText(block.slice(Math.max(0, checkIdx - 80), checkIdx + match[0]!.length + 40)));

  // Само-состояния активатора (до @Check), например у «Заколки цветущих цветов»: «Вы Скрыты на 1 минуту».
  const selfConditions: ActivationConditionEffect[] = [];
  const effectBody = preCheckHtml.split(/<strong>\s*(?:Эффект|Effect)\s*:?\s*<\/strong>/i)[1] ?? '';
  if (effectBody) {
    // Разбиваем на предложения и берём только те, где субъект — сам активатор («Вы ...» / «You ...»).
    const sentences = effectBody.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      const pt = plainText(
        s
          .replace(/@UUID\[[^\]]+\]\{([^}]*)\}/gi, '$1')
          .replace(/@Condition\[[^\]|]+(?:\|[^\]]*)?\]\{([^}]*)\}/gi, '$1')
          .replace(/@UUID\[Compendium\.[\w-]+\.conditionitems\.Item\.([^\]]+)\]/gi, (_, id) => CONDITION_ID_TO_SLUG[String(id)] ?? ''),
      );
      if (/(?:^|\s)(?:вы\s+(?:становитесь|получаете|скрыт\w*|невидим\w*|ускорен\w*|окруж\w*)|you\s+(?:become|gain|are\s+concealed|are\s+invisible|are\s+quickened))/i.test(pt)) {
        for (const c of extractConditionsFromHtml(s)) {
          if (!selfConditions.some((x) => x.slug === c.slug)) selfConditions.push(c);
        }
      }
    }
  }

  const outcomes: Partial<Record<SaveOutcomeKey, ActivationSaveTier>> = {};

  // 1. Попытка разобрать 4-уровневый блок (<p><strong>Критический успех</strong> …).
  OUTCOME_HEADING_RE.lastIndex = 0;
  const headings: { key: SaveOutcomeKey; start: number; bodyStart: number }[] = [];
  for (const hm of postCheckHtml.matchAll(OUTCOME_HEADING_RE)) {
    headings.push({
      key: mapOutcomeHeading(hm[1]!),
      start: hm.index ?? 0,
      bodyStart: (hm.index ?? 0) + hm[0]!.length,
    });
  }

  if (headings.length > 0) {
    const tierRawHtml: Partial<Record<SaveOutcomeKey, string>> = {};
    for (let i = 0; i < headings.length; i++) {
      const cur = headings[i]!;
      const end = i + 1 < headings.length ? headings[i + 1]!.start : postCheckHtml.length;
      const body = postCheckHtml.slice(cur.bodyStart, end);
      tierRawHtml[cur.key] = body;
      const bodyPlain = plainText(body);
      if (/^(?:существо|цель|the\s+creature|the\s+target)\s+(?:невредим|не\s+подверг|is\s+unaffected)/i.test(bodyPlain)) {
        outcomes[cur.key] = { conditions: [], effectUuids: [] };
        continue;
      }
      outcomes[cur.key] = {
        conditions: extractConditionsFromHtml(body),
        effectUuids: extractTierEffectUuids(body),
      };
    }

    // Обрабатываем «Как при провале, но…» / «As failure, except…» (напр. Плащ правосудия).
    const inherit = (from: SaveOutcomeKey, to: SaveOutcomeKey): void => {
      const raw = tierRawHtml[to];
      const src = outcomes[from];
      const dst = outcomes[to];
      if (!raw || !src || !dst) return;
      const pt = plainText(raw);
      const matchesRef =
        from === 'failure'
          ? /(?:как\s+(?:при\s+)?провале|как\s+провал|as\s+failure)/i.test(pt)
          : /(?:как\s+(?:при\s+)?успехе|как\s+успех|as\s+success)/i.test(pt);
      if (!matchesRef) return;
      const inheritedDur = parseEffectDurationText(tierRawHtml[from] ?? '');
      for (const c of dst.conditions) {
        if (!c.duration && inheritedDur) {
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
    };
    inherit('failure', 'criticalFailure');
    inherit('success', 'failure');
  } else {
    // 2. Однострочный формат без 4 заголовков (напр. «Заколка цветущих цветов»:
    // «должно преуспеть в спасброске ..., иначе будет Ослеплено до конца своего следующего хода (или получит Слепоту ... при критическом провале)»).
    const inlineSlice = postCheckHtml.split(/<hr\s*\/?>/i)[0] ?? postCheckHtml;
    const critParenRe =
      /\(([^)]*(?:при\s+критическом\s+провале|на\s+критическом\s+провале|on\s+a\s+critical\s+failure)[^)]*)\)/i;
    const critMatch = critParenRe.exec(inlineSlice);
    const mainPart = critMatch ? inlineSlice.slice(0, critMatch.index) + inlineSlice.slice(critMatch.index + critMatch[0]!.length) : inlineSlice;

    const failConds = extractConditionsFromHtml(mainPart);
    const failEffects = extractTierEffectUuids(mainPart);
    if (failConds.length || failEffects.length) {
      outcomes.failure = { conditions: failConds, effectUuids: failEffects };
    }

    if (critMatch) {
      const critBody = critMatch[1]!;
      const critConds = extractConditionsFromHtml(critBody);
      const critEffects = extractTierEffectUuids(critBody);
      const isAdditive = /(?:дополнительно|также|плюс|additionally|also|plus|and\s+is)/i.test(plainText(critBody));
      const mergedConds = isAdditive
        ? [
            ...failConds.map((c) => ({ ...c, ...(c.duration ? { duration: { ...c.duration } } : {}) })),
            ...critConds.filter((c) => !failConds.some((f) => f.slug === c.slug)),
          ]
        : critConds.length
          ? critConds
          : failConds.map((c) => ({ ...c, ...(c.duration ? { duration: { ...c.duration } } : {}) }));
      const mergedEffects = isAdditive ? [...new Set([...failEffects, ...critEffects])] : critEffects.length ? critEffects : [...failEffects];
      if (mergedConds.length || mergedEffects.length) {
        outcomes.criticalFailure = { conditions: mergedConds, effectUuids: mergedEffects };
      }
    } else if (failConds.length || failEffects.length) {
      // Если отдельного критического провала нет, при крит. провале накладывается то же, что при провале.
      outcomes.criticalFailure = {
        conditions: failConds.map((c) => ({ ...c, ...(c.duration ? { duration: { ...c.duration } } : {}) })),
        effectUuids: [...failEffects],
      };
    }
  }

  return {
    save: { statistic, dc, basic, selfConditions, outcomes },
    preCheckHtml,
  };
}

function extractLightToggle(
  item: Any,
  block: string,
  spell: { uuid: string; rank: number } | null,
  frequency: ParsedFrequency | null,
  save: ActivationSaveSpec | null,
  roll: ActivationRollSpec | null,
): ActivationLightToggle | null {
  if (save || roll || frequency) return null;
  const rules: Any[] = Array.isArray(item?.system?.rules) ? item.system.rules : [];
  const itemId = String(item?.id ?? item?._id ?? item?.slug ?? 'item');
  const effectSlug = `lodge-light-${itemId}`;

  const mentionsLightSpell = Boolean(spell?.uuid?.includes(LIGHT_SPELL_ID)) || block.includes(LIGHT_SPELL_ID);
  const blockPlain = plainText(block);
  const mentionsLightWords = /(?:излуча\w*\s+свет|glows?\s+with|развеять\s+этот\s+эффект|dismiss\s+the\s+effect|shed(?:s|ding)?\s+(?:bright|dim)\s+light|зажиг\w*|погас\w*|включ\w*\s+свет|источник\w*\s+света|emit[s]?\s+(?:bright|dim)\s+light)/i.test(
    blockPlain,
  );

  // 1. Предмет имеет RuleElement TokenLight, привязанный к переключаемому RollOption (Плащ сияния, Рог солнечного тура и т. д.).
  const tokenLight = rules.find((r) => r?.key === 'TokenLight' && Array.isArray(r.predicate) && r.predicate.length > 0);
  if (tokenLight && (mentionsLightSpell || mentionsLightWords)) {
    const predStrings = tokenLight.predicate.filter((p: unknown): p is string => typeof p === 'string');
    const toggleRule = rules.find(
      (r) =>
        r?.key === 'RollOption' &&
        r.toggleable === true &&
        typeof r.option === 'string' &&
        predStrings.some((p: string) => p === r.option || p.startsWith(`${r.option}:`)),
    );
    if (toggleRule) {
      const bright = Math.max(0, Number(tokenLight.value?.bright ?? 20) || 0);
      const dim = Math.max(bright, Number(tokenLight.value?.dim ?? bright * 2) || bright * 2);
      return {
        domain: String(toggleRule.domain ?? 'all'),
        option: String(toggleRule.option),
        bright,
        dim,
        effectSlug,
        hasNativeLight: true,
      };
    }
  }

  // 2. Активация явно ссылается на заклинание «Свет» (Light) и допускает включение/выключение (Wayfinder, Плащи, фонари без RollOption).
  if (mentionsLightSpell && (mentionsLightWords || String(item?.slug ?? '') === 'wayfinder')) {
    const rank = spell?.rank ?? 1;
    const bright = rank >= 4 ? 60 : 20;
    const dim = rank >= 4 ? 120 : 40;
    return {
      domain: '',
      option: '',
      bright,
      dim,
      effectSlug,
      hasNativeLight: false,
    };
  }

  return null;
}

function isLightActivationActive(actor: Any, item: Any, lt: ActivationLightToggle): boolean {
  const hasEffect = (actor?.itemTypes?.effect ?? []).some(
    (e: Any) => e.slug === lt.effectSlug || (e.flags?.lodge?.lightItemId && e.flags.lodge.lightItemId === item.id),
  );
  if (hasEffect) return true;
  if (lt.option) {
    for (const dom of Object.values(actor?.synthetics?.toggles ?? {}) as Any[]) {
      for (const t of Object.values(dom ?? {}) as Any[]) {
        if (t && t.option === lt.option && (!t.itemId || t.itemId === item.id)) {
          return Boolean(t.checked);
        }
      }
    }
    if (actor?.rollOptions?.all?.[lt.option]) return true;
  }
  return false;
}

/** Список itemId:option для световых RollOption, которые уже управляются кнопкой активации предмета. */
export function lightToggleOptionsOf(actor: Any): Set<string> {
  const out = new Set<string>();
  for (const item of actor?.inventory?.contents ?? []) {
    if (item.isIdentified === false) continue;
    for (const raw of rawActivationsOf(item)) {
      if (raw.lightToggle?.option) {
        out.add(`${item.id}:${raw.lightToggle.option}`);
      }
    }
  }
  return out;
}

function formatDurationRu(d: ActivationConditionDuration): string {
  if (d.unit === 'rounds') {
    if (d.value === 0) return 'до конца хода';
    if (d.value === 1) return d.expiry === 'turn-end' ? 'до конца след. хода' : '1 раунд';
    return `${d.value} раунд.`;
  }
  if (d.unit === 'minutes') return `${d.value} мин.`;
  if (d.unit === 'hours') return `${d.value} ч.`;
  if (d.unit === 'days') return `${d.value} дн.`;
  if (d.unit === 'encounter') return 'до конца боя';
  return 'постоянно';
}

function formatDurationRuSafe(dur: ActivationConditionDuration): string {
  return formatDurationRu(dur);
}

/** Создаёт или обновляет временный эффект со состоянием и (опционально) поддержкой накопления + сброса таймера. */
export async function applyActivationConditions(
  receiver: Any,
  origin: Any,
  item: Any,
  conditions: ActivationConditionEffect[],
  options: { nowSeconds?: number; onStacking?: boolean } = {},
): Promise<string[]> {
  if (!receiver || !conditions.length) return [];
  const applied: string[] = [];
  const itemName = String(item?.name ?? 'Предмет');
  const itemImg = typeof item?.img === 'string' && item.img ? item.img : null;
  const itemRollOptions = item && typeof item.getRollOptions === 'function' ? item.getRollOptions('origin:item') : [];
  const nowSeconds = options.nowSeconds ?? Number(G.game?.time?.worldTime ?? 0) ?? 0;

  for (const cond of conditions) {
    const base = G.game?.pf2e?.ConditionManager?.getCondition?.(cond.slug);
    if (!base) {
      if (typeof receiver.increaseCondition === 'function') {
        const valFallback = VALUED_CONDITIONS.has(cond.slug) ? Math.max(1, Math.trunc(cond.value ?? 1)) : null;
        const existing = receiver.getCondition?.(cond.slug);
        if (valFallback !== null) {
          if (!existing || Number(existing.value ?? 0) < valFallback) {
            await receiver.increaseCondition(cond.slug, { value: valFallback });
          }
          applied.push(`${cond.slug} ${valFallback}`);
        } else {
          if (!existing) await receiver.increaseCondition(cond.slug);
          applied.push(cond.slug);
        }
      }
      continue;
    }
    const condName = String(base.name ?? cond.slug);
    const val = VALUED_CONDITIONS.has(cond.slug) ? Math.max(1, Math.trunc(cond.value ?? 1)) : null;

    const stack = cond.stacking ?? null;
    const slugKey = `lodge-act-${String(item?.slug ?? item?.id ?? 'item')}-${cond.slug}`;
    const existingEff = (receiver.itemTypes?.effect ?? []).find(
      (e: Any) =>
        (e.flags?.lodge?.npcSaveCondition?.actionSlug &&
          e.flags?.lodge?.npcSaveCondition?.actionSlug === String(item?.slug ?? item?.id ?? 'item') &&
          e.flags?.lodge?.npcSaveCondition?.conditionSlug === cond.slug) ||
        e.system?.slug === slugKey,
    );

    if (stack && existingEff && val !== null) {
      const prevVal = Math.max(
        1,
        Number(existingEff.flags?.lodge?.npcSaveCondition?.value ?? receiver.getCondition?.(cond.slug)?.value ?? 1) || 1,
      );
      const nextVal = Math.min(stack.max, prevVal + stack.increment);
      const dur = cond.duration;
      const durLabel = dur ? formatDurationRuSafe(dur) : null;
      const conditionUuid =
        base._stats?.compendiumSource ?? base.sourceId ?? `Compendium.pf2e.conditionitems.Item.${base._id ?? base.id}`;
      const nextRule: Json = {
        key: 'GrantItem',
        uuid: conditionUuid,
        onDeleteActions: { grantee: 'restrict' },
        alterations: [{ mode: 'override', property: 'badge-value', value: nextVal }],
      };
      const timed = Boolean(dur && dur.unit !== 'encounter');
      const expiryOwnerActor =
        dur?.expiryOwner === 'target'
          ? receiver
          : dur?.expiryOwner === 'origin'
            ? origin
            : dur?.expiry === 'turn-end'
              ? receiver
              : origin;
      const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
      const ownerCombatant = combat?.combatants?.find?.((c: Any) => c.actorId === expiryOwnerActor?.id) ?? null;
      const currentCombatant = combat?.combatant ?? null;
      const ownerInit = ownerCombatant && typeof ownerCombatant.initiative === 'number' ? ownerCombatant.initiative : null;
      const curInit = currentCombatant && typeof currentCombatant.initiative === 'number' ? currentCombatant.initiative : null;
      const startInit =
        timed && dur?.unit === 'rounds' && ownerInit !== null
          ? ownerInit
          : curInit;
      // В PF2e переход к новому раунду сдвигает worldTime на +6 до хода цели с большей инициативой:
      // для «до конца следующего хода цели» (1 раунд, turn-end), если цель ещё не ходила в этом раунде (ownerInit < curInit),
      // нужен value: 0, иначе эффект провисит лишний раунд!
      const effectiveDurVal =
        timed && dur && dur.unit === 'rounds' && dur.expiry === 'turn-end' && dur.value === 1 && ownerCombatant && currentCombatant && ownerCombatant.id !== currentCombatant.id && ownerInit !== null && curInit !== null && ownerInit < curInit
          ? 0
          : timed && dur
            ? Math.max(0, Math.trunc(dur.value))
            : -1;
      // Пересоздаём эффект, чтобы GrantItem гарантированно перевыдал состояние с новым badge-value (1 → 2 → 3 → 4).
      await receiver.deleteEmbeddedDocuments('Item', [existingEff.id]);
      const recreated: Any = {
        type: 'effect',
        name: `${condName} ${nextVal} (${itemName})`,
        img: base.img || itemImg || 'systems/pf2e/icons/default-icons/effect.svg',
        system: {
          slug: slugKey,
          description: { value: String(base.system?.description?.value ?? '') },
          rules: [nextRule],
          level: { value: Number(item?.level ?? 0) || 0 },
          duration: {
            value: effectiveDurVal,
            unit: dur?.unit ?? 'unlimited',
            expiry: timed ? (dur?.expiry ?? 'turn-start') : null,
            sustained: false,
          },
          start: { value: nowSeconds, initiative: startInit },
          tokenIcon: { show: true },
          context: {
            origin: {
              actor: expiryOwnerActor.uuid,
              token: null,
              item: item?.uuid ?? null,
              spellcasting: null,
              rollOptions: itemRollOptions,
            },
            target: { actor: receiver.uuid, token: null },
            roll: null,
          },
        },
        flags: {
          lodge: {
            npcSaveCondition: {
              sourceActorId: String(origin?.id ?? ''),
              actionSlug: String(item?.slug ?? item?.id ?? 'item'),
              conditionSlug: cond.slug,
              value: nextVal,
              max: stack.max,
              increment: stack.increment,
              resetDurationOnRepeat: Boolean(stack.resetDurationOnRepeat),
            },
          },
        },
      };
      const beforeRec = effectIds(receiver);
      const createdRec = await receiver.createEmbeddedDocuments('Item', [recreated]);
      if (typeof options.nowSeconds === 'number' && createdRec?.[0] && Number(createdRec[0].system?.start?.value) !== nowSeconds) {
        await createdRec[0].update({ 'system.start.value': nowSeconds });
      }
      await replaceRepeatedEffects(receiver, beforeRec);
      applied.push(
        `${condName} ${prevVal} → ${nextVal}${nextVal >= stack.max ? ' (макс.)' : ''}${durLabel ? ` (таймер обновлён: ${durLabel})` : ''}`,
      );
      continue;
    }

    if (!cond.duration || cond.duration.unit === 'unlimited') {
      // Без фиксированной длительности — накладываем состояние напрямую.
      const existing = receiver.getCondition?.(cond.slug);
      if (val !== null) {
        if (existing && typeof existing.value === 'number') {
          if (existing.value < val) {
            await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, receiver, val);
          }
        } else {
          await receiver.increaseCondition(cond.slug, { value: val });
        }
        applied.push(`${condName} ${val}`);
      } else {
        if (!existing) await receiver.increaseCondition(cond.slug);
        applied.push(condName);
      }
      continue;
    }

    const dur = cond.duration;
    const conditionUuid =
      base._stats?.compendiumSource ?? base.sourceId ?? `Compendium.pf2e.conditionitems.Item.${base._id ?? base.id}`;
    const grantRule: Json = {
      key: 'GrantItem',
      uuid: conditionUuid,
      onDeleteActions: { grantee: 'restrict' },
      ...(val !== null ? { alterations: [{ mode: 'override', property: 'badge-value', value: val }] } : {}),
    };
    const timed = dur.unit !== 'encounter';
    const durLabel = formatDurationRuSafe(dur);
    const effectTitle = `${condName}${val !== null ? ` ${val}` : ''} (${itemName})`;
    const expiryOwnerActor =
      dur.expiryOwner === 'target'
        ? receiver
        : dur.expiryOwner === 'origin'
          ? origin
          : dur.expiry === 'turn-end'
            ? receiver
            : origin;
    const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
    const ownerCombatant = combat?.combatants?.find?.((c: Any) => c.actorId === expiryOwnerActor?.id) ?? null;
    const currentCombatant = combat?.combatant ?? null;
    const ownerInit = ownerCombatant && typeof ownerCombatant.initiative === 'number' ? ownerCombatant.initiative : null;
    const curInit = currentCombatant && typeof currentCombatant.initiative === 'number' ? currentCombatant.initiative : null;
    // В PF2e переход к новому раунду сдвигает worldTime на +6 до хода цели с большей инициативой:
    // для «до конца следующего хода цели» (1 раунд, turn-end), если цель ещё не ходила в этом раунде (ownerInit < curInit),
    // нужен value: 0, иначе эффект провисит лишний раунд!
    const startInit =
      timed && dur.unit === 'rounds' && ownerInit !== null
        ? ownerInit
        : curInit;
    const effectiveDurVal =
      timed && dur.unit === 'rounds' && dur.expiry === 'turn-end' && dur.value === 1 && ownerCombatant && currentCombatant && ownerCombatant.id !== currentCombatant.id && ownerInit !== null && curInit !== null && ownerInit < curInit
        ? 0
        : timed
          ? Math.max(0, Math.trunc(dur.value))
          : -1;
    const source: Any = {
      type: 'effect',
      name: effectTitle,
      img: base.img || itemImg || 'systems/pf2e/icons/default-icons/effect.svg',
      system: {
        slug: slugKey,
        description: { value: String(base.system?.description?.value ?? '') },
        rules: [grantRule],
        level: { value: Number(item?.level ?? 0) || 0 },
        duration: {
          value: effectiveDurVal,
          unit: dur.unit,
          expiry: timed ? (dur.expiry ?? 'turn-start') : null,
          sustained: false,
        },
        start: { value: nowSeconds, initiative: startInit },
        tokenIcon: { show: true },
        context: {
          origin: {
            actor: expiryOwnerActor.uuid,
            token: null,
            item: item?.uuid ?? null,
            spellcasting: null,
            rollOptions: itemRollOptions,
          },
          target: { actor: receiver.uuid, token: null },
          roll: null,
        },
      },
      ...(stack
        ? {
            flags: {
              lodge: {
                npcSaveCondition: {
                  sourceActorId: String(origin?.id ?? ''),
                  actionSlug: String(item?.slug ?? item?.id ?? 'item'),
                  conditionSlug: cond.slug,
                  value: val ?? 1,
                  max: stack.max,
                  increment: stack.increment,
                  resetDurationOnRepeat: Boolean(stack.resetDurationOnRepeat),
                },
              },
            },
          }
        : {}),
    };
    const before = effectIds(receiver);
    const createdEff = await receiver.createEmbeddedDocuments('Item', [source]);
    if (typeof options.nowSeconds === 'number' && createdEff?.[0] && Number(createdEff[0].system?.start?.value) !== nowSeconds) {
      await createdEff[0].update({ 'system.start.value': nowSeconds });
    }
    await replaceRepeatedEffects(receiver, before);
    applied.push(`${condName}${val !== null ? ` ${val}` : ''} (${durLabel})`);
  }
  return applied;
}

export async function applyActivationSaveTier(
  receiver: Any,
  origin: Any,
  item: Any,
  tier: ActivationSaveTier | undefined,
): Promise<string[]> {
  if (!receiver || !tier) return [];
  const applied = await applyActivationConditions(receiver, origin, item, tier.conditions);
  const itemRollOptions = item && typeof item.getRollOptions === 'function' ? item.getRollOptions('origin:item') : [];
  for (const uuid of tier.effectUuids) {
    const doc = G.fromUuidSync?.(uuid);
    if (!doc || doc.documentName !== 'Item') continue;
    if (doc.type === 'condition') {
      await receiver.increaseCondition(doc.slug ?? doc.system?.slug);
      applied.push(String(doc.name));
      continue;
    }
    if (doc.type !== 'effect') continue;
    const source = structuredClone(doc.toObject());
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
    source.system = {
      ...(source.system ?? {}),
      context: {
        origin: {
          actor: origin.uuid,
          token: null,
          item: item?.uuid ?? null,
          spellcasting: null,
          rollOptions: itemRollOptions,
        },
        target: { actor: receiver.uuid, token: null },
        roll: null,
      },
    };
    const before = effectIds(receiver);
    await receiver.createEmbeddedDocuments('Item', [source]);
    await replaceRepeatedEffects(receiver, before);
    applied.push(String(doc.name));
  }
  return applied;
}

export function findRawActivation(item: Any, activationId: string | null): RawActivation | null {
  const raws = rawActivationsOf(item);
  if (!raws.length) return null;
  return (activationId ? raws.find((r) => r.activationId === activationId) : raws[0]) ?? raws[0] ?? null;
}

const STAFF_CAST_RE = /(?:трат[а-яё]*\s+заряд[а-яё]*\s+посох|расход[а-яё]*\s+заряд[а-яё]*\s+посох|сотвор[а-яё]*\s+заклинан[а-яё]*\s+из\s+(?:его\s+)?списк[а-яё]*|spend[^.<]*charges[^.<]*from\s+the\s+staff|expend[^.<]*charges[^.<]*from\s+the\s+staff|cast\s+a\s+spell\s+from\s+its\s+list)/i;

/** Количество бусин по формуле урона у Necklace of Fireballs (I–VII). */
const NECKLACE_BEADS: Record<string, Record<string, number>> = {
  'necklace-of-fireballs-i': { '6d6': 1, '4d6': 2 },
  'necklace-of-fireballs-ii': { '8d6': 1, '6d6': 2, '4d6': 2 },
  'necklace-of-fireballs-iii': { '10d6': 1, '8d6': 2 },
  'necklace-of-fireballs-iv': { '12d6': 1, '10d6': 2, '8d6': 2 },
  'necklace-of-fireballs-v': { '14d6': 1, '12d6': 2, '10d6': 2 },
  'necklace-of-fireballs-vi': { '16d6': 1, '14d6': 2, '12d6': 2 },
  'necklace-of-fireballs-vii': { '18d6': 1, '16d6': 2, '14d6': 2 },
};

function beadKeyOf(slug: string, raw: RawActivation): string | null {
  const table = NECKLACE_BEADS[slug];
  if (!table) return null;
  const f = raw.roll?.formula?.replace(/\s+/g, '').toLowerCase() ?? '';
  if (table[f]) return f;
  for (const k of Object.keys(table)) {
    if (raw.name.toLowerCase().includes(k) || raw.description.toLowerCase().includes(k)) return k;
  }
  return null;
}

const OBJECT_ONLY_OIL_SLUGS = new Set([
  'oil-of-potency',
  'oil-of-potency-greater',
  'oil-of-potency-major',
  'oil-of-keen-edges',
  'oil-of-mending',
  'oil-of-weightlessness',
  'oil-of-weightlessness-greater',
  'oil-of-ablation',
  'oil-of-object-animation',
  'sovereign-glue',
  'universal-solvent',
  'anticorrosion-oil',
  'antimagic-oil',
  'bane-oil',
]);

function isDrugItem(item: Any): boolean {
  if (item?.type !== 'consumable') return false;
  const cat = String(item?.system?.category ?? '');
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  return cat === 'drug' || traits.includes('drug');
}

function isBeneficialConsumable(item: Any): boolean {
  if (item?.type !== 'consumable') return false;
  const cat = String(item?.system?.category ?? '');
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  if (cat === 'poison' || cat === 'drug' || traits.includes('drug') || (traits.includes('poison') && cat !== 'potion' && !traits.includes('potion'))) return false;
  const slug = String(item?.slug ?? item?.system?.slug ?? '').toLowerCase();
  if (OBJECT_ONLY_OIL_SLUGS.has(slug)) return false;
  const isPem = ['potion', 'elixir', 'mutagen', 'oil'].includes(cat) || traits.some((t) => ['potion', 'elixir', 'mutagen'].includes(t));
  if (!isPem) return false;
  if (cat === 'oil' || traits.includes('oil')) {
    const desc = plainText(String(item?.system?.description?.value ?? '')).slice(0, 260);
    if (/(?:apply\s+to\s+(?:a|one)\s+(?:weapon|armor|shield|object|item)|нанес[а-яё]*\s+на\s+(?:оружие|доспех|щит|предмет))/i.test(desc)) {
      return false;
    }
  }
  return true;
}

function parseDrugAffliction(item: Any, html: string): ParsedAffliction | null {
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  const sourceUuid = typeof (item?.sourceId ?? item?._stats?.compendiumSource) === 'string'
    ? String(item.sourceId ?? item._stats?.compendiumSource)
    : null;
  const fromCard=combatCard(item);
  if(fromCard?.kind==='drug' && fromCard.affliction)return {...fromCard.affliction,kind:'drug'};
  if(item.slug==='matsukis-medicinal-wine')return {name:item.name,dc:18,kind:'drug',save:'fortitude',sourceUuid,virulent:false,onsetSeconds:null,onsetText:'',maxDurationSeconds:600,maxDurationText:'10 мин',stages:[]};
  const parsed = parseAfflictionFromHtml(String(item?.name ?? 'Препарат'), 'poison', [html], traits, sourceUuid, {
    defaultSave: 'fortitude',
    resolveUuid: (uuid: string) => {
      const doc = G.fromUuidSync?.(uuid);
      return typeof doc?.name === 'string' && doc.name ? doc.name : null;
    },
  });
  if (!parsed) return null;
  return { ...parsed, kind: 'drug' };
}

function isClassTraitSlug(slug: string): boolean {
  const dict = G.CONFIG?.PF2E?.classTraits;
  return Boolean(dict && slug in dict);
}

const CAST_A_SPELL_HEADER_RE = /^(?:cast\s+a\s+spell|сотворен(?:ие|ия)\s+заклинан[а-яё]*|активац[а-яё]*\s*[-—:]?\s*сотворен[а-яё]*\s+заклинан[а-яё]*)$/i;
const ASSUMING_SUCCESS_RE = /^(?:assuming\s+success|предполагая\s+успех)/i;

function parseFromDescription(item: Any, html: string, prefix = '', isRune = false): RawActivation[] {
  const headerRe = /<p>\s*<strong>\s*(?:Активац(?:ия|ии)|Активция|Активировать|Activate|Действие)\s*:?/i;
  let blocks = html.split(headerRe).slice(1);
  if (!blocks.length) {
    const plainHeaderRe = /(?:<p>|\n|^)\s*(?:Активац(?:ия|ии)|Активция|Активировать|Activate)\s*:/i;
    blocks = html.split(plainHeaderRe).slice(1);
  }
  if (!blocks.length) return [];
  const itemLevel = Number(item.level ?? item.system?.level?.value ?? 1) || 1;
  const slug = String(item.slug ?? item.system?.slug ?? '');
  const itemTraits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const drug = isDrugItem(item);
  const beneficial = isBeneficialConsumable(item);
  const result: RawActivation[] = [];
  blocks.forEach((rawBlock, index) => {
    const block = '<p><strong>Активация' + rawBlock;
    const blockPlain = plainText(block);
    const headEnd = rawBlock.indexOf('</strong>');
    const headTitle = headEnd >= 0 ? plainText(rawBlock.slice(0, headEnd)).replace(/^[—:\-\s]+/, '').trim() : '';
    if (ASSUMING_SUCCESS_RE.test(headTitle)) return;
    // Посохи тратят заряды через вкладку заклинаний, не через отдельную пустую активацию.
    if (
      itemTraits.includes('staff') &&
      !isRune &&
      (STAFF_CAST_RE.test(blockPlain) || CAST_A_SPELL_HEADER_RE.test(headTitle) || /cast\s+a\s+spell|сотворен[а-яё]*\s+заклинан/i.test(headTitle) || /@UUID\[Compendium\.[\w-]+\.actionspf2e\.Item\.aBQ8ajvEBByv45yz\]/i.test(block))
    ) {
      return;
    }
    // Специальные палочки и сердца заклинаний управляются во вкладке «Колдовство».
    if (!isRune && itemTraits.includes('spellheart') && SPELL_LINK.test(block)) {
      return;
    }
    if (!isRune && itemTraits.includes('wand') && (SPELL_LINK.test(block) || CAST_A_SPELL_HEADER_RE.test(headTitle) || /cast\s+a\s+spell|@UUID\[Compendium\.[\w-]+\.actionspf2e\.Item\.aBQ8ajvEBByv45yz\]/i.test(block))) {
      return;
    }
    const glyph = parseGlyph(block);
    const frequency = parseFrequency(block);
    const spellsInBlock = drug ? [] : parseSpellsFromBlock(block, itemLevel);
    const primarySpell = spellsInBlock[0] ?? null;
    const roll = drug ? null : extractActivationRoll(item, block, slug);
    const drugAffliction = drug && index === 0 ? parseDrugAffliction(item, html) : null;
    // Для препаратов (drug) НЕ строим вражеский спасбросок — испытание Стойкости идёт на самого героя.
    const parsedSave = drug ? null : parseActivationSave(block);
    const save = parsedSave?.save ?? null;
    const lightToggle = drug ? null : extractLightToggle(item, block, primarySpell, frequency, save, roll);

    // Ищем само-эффект только в части блока ДО спасброска/исходов (чтобы не вешать на героя штраф цели из Провала!).
    const selfScopeHtml = parsedSave ? parsedSave.preCheckHtml : block;
    const wholeEffectUuid = blocks.length === 1 && !save && !drug ? parseEffectFromBlock(html) : null;
    let effectUuid = lightToggle
      ? null
      : (parseEffectFromBlock(selfScopeHtml) ??
          wholeEffectUuid ??
          SPECIFIC_ITEM_EFFECTS[slug]?.[index] ??
          (index === 0 && !roll && !save && !drug ? resolveSlugEffectUuid(slug) : null));
    let durationOverride: ActivationDuration | null = null;
    let syntheticEffect: SyntheticEffectSpec | null = null;
    if (!lightToggle && !effectUuid && !save && !drug && primarySpell) {
      const resolved = resolveSpellActivationEffect(item, block, primarySpell, isRune);
      effectUuid = resolved.effectUuid;
      durationOverride = resolved.durationOverride;
      syntheticEffect = resolved.syntheticEffect;
    }
    if (!lightToggle && !effectUuid && !syntheticEffect && !primarySpell && !save && !drug && (!roll || slug.toLowerCase().includes('potion-of-resistance'))) {
      syntheticEffect = resolveSyntheticBuffEffect(item, block, slug);
    }
    const baseTitle =
      headTitle ||
      (lightToggle
        ? `Свет (${lightToggle.bright}/${lightToggle.dim} фт)`
        : drugAffliction
          ? `Принять (${SAVE_STAT_LABELS[drugAffliction.save]} КС ${drugAffliction.dc ?? '?'})`
          : save
            ? `${SAVE_STAT_LABELS[save.statistic]} КС ${save.dc}`
            : String(item.name));
    const traits = parseTraitsFromBlock(block);
    const allowAllyTarget =
      beneficial ||
      (!save && !drug && !lightToggle && (roll?.kind === 'healing'));

    // Если в одном блоке активации указано несколько заклинаний («cast X or Y» / «каждое заклинание раз в день») —
    // создаём отдельную строку на каждое заклинание (не теряя 2-е, 3-е и т. д.).
    if (!lightToggle && !drug && spellsInBlock.length > 1) {
      const freqPerSpell = /(?:for\s+each\s+spell|each\s+spell|каждое\s+заклинание)/i.test(blockPlain);
      spellsInBlock.forEach((sp, spIdx) => {
        const spTitle = sp.name ? (headTitle && !CAST_A_SPELL_HEADER_RE.test(headTitle) ? `${headTitle}: ${sp.name}` : sp.name) : baseTitle;
        const resolved = !effectUuid && !save ? resolveSpellActivationEffect(item, block, sp, isRune) : null;
        result.push({
          activationId: `${prefix}desc-${index}-sp${spIdx}`,
          name: spTitle,
          glyph,
          traits,
          frequency,
          ...(frequency && !freqPerSpell ? { frequencyKey: `${prefix}desc-${index}` } : {}),
          effectUuid: effectUuid ?? resolved?.effectUuid ?? null,
          durationOverride: durationOverride ?? resolved?.durationOverride ?? null,
          syntheticEffect: syntheticEffect ?? resolved?.syntheticEffect ?? null,
          spellUuid: sp.uuid,
          spellRank: sp.rank,
          ...(allowAllyTarget ? { allowAllyTarget: true } : {}),
          roll,
          save,
          lightToggle: null,
          description: block,
        });
      });
      return;
    }

    result.push({
      activationId: `${prefix}desc-${index}`,
      name: baseTitle,
      glyph,
      traits,
      frequency,
      effectUuid,
      durationOverride,
      syntheticEffect,
      spellUuid: lightToggle ? null : (primarySpell?.uuid ?? null),
      spellRank: primarySpell?.rank ?? null,
      ...(drugAffliction ? { drugAffliction } : {}),
      ...(allowAllyTarget ? { allowAllyTarget: true } : {}),
      roll,
      save,
      lightToggle,
      description: block,
    });
  });
  return result;
}

function parseFromActionDoc(doc: Any, activationId: string): RawActivation {
  const html = String(doc.system?.description?.value ?? '');
  const time = String(doc.system?.actionType?.value ?? '');
  const actions = Number(doc.system?.actions?.value ?? 0) || 0;
  const glyph = time === 'reaction' ? 'R' : time === 'free' ? 'F' : actions >= 1 && actions <= 3 ? String(actions) : parseGlyph(html);
  const freq = doc.system?.frequency;
  const frequency: ParsedFrequency | null = freq?.max
    ? { max: Number(freq.max) || 1, per: (freq.per ?? 'day') as ParsedFrequency['per'], label: `${freq.max}/${freq.per}` }
    : parseFrequency(html);
  const parsedSave = parseActivationSave(html);
  const save = parsedSave?.save ?? null;
  let effectUuid = doc.system?.selfEffect?.uuid ?? parseEffectFromBlock(parsedSave ? parsedSave.preCheckHtml : html);
  const spell = parseSpellFromBlock(html, Number(doc.system?.level?.value ?? 1) || 1);
  let durationOverride: ActivationDuration | null = null;
  let syntheticEffect: SyntheticEffectSpec | null = null;
  if (!effectUuid && !save && spell) {
    const resolved = resolveSpellActivationEffect(doc, html, spell, true);
    effectUuid = resolved.effectUuid;
    durationOverride = resolved.durationOverride;
    syntheticEffect = resolved.syntheticEffect;
  }
  return {
    activationId,
    name: String(doc.name ?? 'Активация'),
    glyph,
    traits: Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [],
    frequency,
    effectUuid,
    durationOverride,
    syntheticEffect,
    spellUuid: spell?.uuid ?? null,
    spellRank: spell?.rank ?? null,
    roll: extractActivationRoll(doc, html, String(doc.slug ?? doc.system?.slug ?? '')),
    save,
    lightToggle: null,
    description: html,
  };
}

function rawActivationsOf(item: Any): RawActivation[] {
  if(preparationOnly(item))return [];
  const card=combatCard(item);
  const base:RawActivation = {activationId:'desc-0',name:String(item?.name??''),glyph:'1',traits:['manipulate'],frequency:null,
    effectUuid:null,durationOverride:null,syntheticEffect:null,spellUuid:null,spellRank:null,description:String(item?.system?.description?.value??'')};
  const key=String(item?.slug??'');
  if(item?.type==='effect' && key.startsWith('lodge-dose-')){
    if(item.isExpired || item.system.expired)return [];
    if(key==='lodge-dose-meal')return [{...base,activationId:'meal',glyph:null,name:'Завершить плотную еду · снять недостатки мутагена',traits:[]}];
    if(key.startsWith('lodge-dose-metabolism-booster-')){
      const formula=key.endsWith('major')?'4d6':'3d6';
      return [{...base,activationId:'retaliate',glyph:null,traits:[],name:'После урона вблизи · нападающему '+formula+' силового урона за безоружный удар или оружие без досягаемости',
        roll:{kind:'damage',formula,damageType:'force'}}];
    }
    const source=key.slice('lodge-dose-'.length),dose=combatCard(source);
    const dmg=dose?.damages?.[0],save=dose?.checks?.[0];
    if(!dmg)return [];
    if(dose?.delivery==='skin'){
      const resistance=source.endsWith('major')?8:source.endsWith('greater')?5:3;
      return [
        {...base,glyph:'R',activationId:'mucus',name:'После попадания · '+dmg.formula+' продолжительного урона ядом',
          roll:{kind:'damage',formula:dmg.formula+'[persistent,poison]',damageType:'poison'}},
        {...base,glyph:'R',activationId:'guard',name:'Смягчить удар · сопротивление '+resistance+' физическому урону этого удара'},
      ];
    }
    if(!save)return [];
    const area=/@Template\[(line|cone)\|distance:(\d+)/i.exec(base.description);
    const roaring=source.startsWith('roaring-potion-');
    const actions:RawActivation[]=[];
    if(roaring && dose?.spells?.[0])actions.push({...base,activationId:'bullhorn',name:'Громовой голос',traits:['concentrate'],spellUuid:dose.spells[0],spellRank:1});
    const fear=(value:number)=>({conditions:[{slug:'frightened',value}],effectUuids:[]});
    return [...actions,{...base,activationId:'exhale',name:(roaring?'Крик · ':'Выдох · ')+dmg.formula+' · '+SAVE_STAT_LABELS[save.statistic]+' КС '+save.dc,
      traits:[],roll:{kind:'damage',formula:dmg.formula,damageType:dmg.type},
      save:{...save,basic:roaring||save.basic,shape:area?.[1]==='line'?'line':'cone',cloud:Number(area?.[2]??15),selfConditions:[],outcomes:roaring?{failure:fear(1),criticalFailure:fear(2)}:{}}}];
  }
  if(card && (key.includes('breath-potion')||key.startsWith('roaring-potion-')||card.delivery==='skin'||key.startsWith('mistform-elixir-'))){
    const skin=card.delivery==='skin',mist=key.startsWith('mistform-');
    const duration:ActivationDuration=mist?(key.endsWith('lesser')?{value:3,unit:'rounds'}:{value:key.endsWith('greater')?5:1,unit:'minutes'}):
      skin&&!key.endsWith('major')?{value:10,unit:'minutes'}:{value:1,unit:'hours'};
    return [{...base,allowAllyTarget:true,name:skin?'Нанести на кожу':mist?'Выпить':key.startsWith('roaring-potion-')?'Выпить · крик на 1 час':'Выпить · выдох на 1 час',
      syntheticEffect:{name:item.name,slug:(mist?'lodge-':'lodge-dose-')+key,description:base.description,img:item.img,level:card.level,
        duration,rules:mist?[{key:'GrantItem',uuid:'Compendium.pf2e.conditionitems.Item.DmAIPqOBomZ7H95W'}]:[]}}];
  }
  if(item?.type==='ammo' && (isSpecialAmmo(item)||card?.activate)){
    return [{...base,name:item.flags?.lodge?.primed?'Готово к выстрелу':'Подготовить выстрел',activationId:'prime'}];
  }
  if(card?.kind==='poison' && card.affliction){
    const affliction=card.affliction;
    return [{...base,glyph:parseGlyph(base.description)??'1',name:(card.delivery==='inhaled'?'Облако · ':'')+SAVE_STAT_LABELS[affliction.save]+' КС '+affliction.dc,
      traits:['manipulate','poison',...(item.system.traits?.value??[])],
      save:{statistic:affliction.save,dc:affliction.dc!,basic:false,affliction,selfConditions:[],outcomes:{},...(card.delivery==='inhaled'?{cloud:10}:{})}}];
  }
  if(card?.delivery==='snare')return [{...base,name:'Использовать и списать'}];
  if(card?.kind==='drug') {
    const drugAffliction=parseDrugAffliction(item,base.description);
    if(drugAffliction)return [{...base,drugAffliction,name:'Принять · Стойкость КС '+drugAffliction.dc}];
  }
  if (!item || !ACTIVATABLE_TYPES.has(String(item.type))) return [];
  // Алхимические бомбы бросаются через «Удары» и списываются там (Блок 3.4).
  if (isAlchemicalBomb(item)) return [];
  const category = String(item.system?.category ?? '');
  // Свитки и палочки со встроенным заклинанием управляются отдельно (в «Палочки, свитки, посохи»).
  if (item.type === 'consumable' && ['scroll', 'wand'].includes(category) && item.system?.spell) return [];
  if (item.flags?.lodge?.embeddedSpell) return [];

  const html = String(item.system?.description?.value ?? item._source?.system?.description?.value ?? '');
  // Яды со стадиями накладываются как недуги (через кнопку «☠ Наложить»), а не как само-баффы.
  // Препараты (drug) НЕ пропускаем: они активируются на самого героя со спасброском Стойкости (Блок 3.2).
  if (item.type === 'consumable' && category === 'poison' && /(?:Стадия|Stage)\s*1\b|Испытание\s*:|Saving Throw\s*:/i.test(html)) {
    return [];
  }

  const list: RawActivation[] = [];
  const slug = String(item.slug ?? item.system?.slug ?? '');

  if (slug && ITEM_ACTIVATION_UUIDS[slug]) {
    ITEM_ACTIVATION_UUIDS[slug]!.forEach((uuid, index) => {
      const doc = G.fromUuidSync?.(uuid);
      if (doc) list.push(parseFromActionDoc(doc, `pack-${index}`));
    });
  } else {
    list.push(...parseFromDescription(item, html));
  }

  if (list.length === 0 && item.type === 'consumable' && ['potion', 'elixir', 'mutagen', 'oil'].includes(category)) {
    const roll = extractActivationRoll(item, html, slug);
    const effectUuid = parseEffectFromBlock(html) ?? resolveSlugEffectUuid(slug);
    const syntheticEffect = !effectUuid && !roll ? resolveSyntheticBuffEffect(item, html, slug) : null;
    if (roll || effectUuid || syntheticEffect) {
      const baseTraits: string[] = Array.isArray(item.system?.traits?.value) ? [...item.system.traits.value] : [];
      if (!baseTraits.includes('manipulate')) baseTraits.push('manipulate');
      list.push({
        activationId: 'desc-0',
        name: String(item.name ?? 'Применить'),
        glyph: parseGlyph(html) ?? '1',
        traits: baseTraits,
        frequency: parseFrequency(html),
        effectUuid,
        durationOverride: null,
        syntheticEffect,
        spellUuid: null,
        spellRank: null,
        ...(isBeneficialConsumable(item) ? { allowAllyTarget: true } : {}),
        roll,
        description: html,
      });
    }
  }

  // Препарат без явного блока Activate — всё равно добавляем активацию приёма на себя.
  if (list.length === 0 && isDrugItem(item)) {
    const drugAffliction = parseDrugAffliction(item, html);
    if (drugAffliction) {
      const baseTraits: string[] = Array.isArray(item.system?.traits?.value) ? [...item.system.traits.value] : [];
      if (!baseTraits.includes('manipulate')) baseTraits.push('manipulate');
      list.push({
        activationId: 'desc-0',
        name: `Принять (${SAVE_STAT_LABELS[drugAffliction.save]} КС ${drugAffliction.dc ?? '?'})`,
        glyph: parseGlyph(html) ?? '1',
        traits: baseTraits,
        frequency: null,
        effectUuid: null,
        durationOverride: null,
        syntheticEffect: null,
        spellUuid: null,
        spellRank: null,
        drugAffliction,
        roll: null,
        save: null,
        lightToggle: null,
        description: html,
      });
    }
  }

  if (item.type==='consumable' && card && !list.length && ['fulu','talisman','potion','elixir','oil','mutagen'].includes(card.kind)) {
    const parsed=parseActivationSave(html);
    const effectUuid=parsed?null:parseEffectFromBlock(html)??resolveSlugEffectUuid(slug);
    list.push({...base,save:parsed?.save??null,roll:extractActivationRoll(item,html,slug),effectUuid,
      allowAllyTarget:isBeneficialConsumable(item),syntheticEffect:!effectUuid&&!parsed?resolveSyntheticBuffEffect(item,html,slug):null});
  }
  if(item.type==='consumable' && card){
    const checks=gearChecks[slug];
    if(checks && list[0]){
      const raw=list[0];
      return checks.map((check,i)=>({...raw,activationId:i?raw.activationId+'-'+i:raw.activationId,
        name:check.title+(check.value?' · +'+check.value:''),frequency:null,allowAllyTarget:false,save:null,
        spellUuid:null,effectUuid:null,syntheticEffect:null,roll:{formula:'1d20',kind:'damage',damageType:'untyped',checkHint:check.hint,skillCheck:check}}));
    }
    for(const act of list){
      if(card.kind==='talisman'||card.kind==='fulu')act.frequency=null;
      const counter=counteractRoll(slug);
      if(counter){
        act.roll=counter;act.spellUuid=null;act.save=null;act.name='Противодействие · '+counter.formula;
        if(slug.startsWith('psyche-salts-')){
          const value=slug.endsWith('greater')?3:slug.endsWith('moderate')?2:1;
          act.effectUuid=null;
          act.syntheticEffect={name:item.name,img:item.img,slug:'lodge-'+slug,level:card.level,description:html,
            duration:{unit:'minutes',value:10},rules:[{key:'FlatModifier',selector:'saving-throw',value,type:'item',predicate:['item:trait:mental']}]};
        }
      }
      if(slug.startsWith('ruby-capacitor') || slug==='lion-badge'||slug==='copper-penny'){
        act.effectUuid=null;act.spellUuid=null;act.save=null;act.syntheticEffect=null;act.roll=null;act.allowAllyTarget=false;
        act.name=slug==='lion-badge'?'Снизить испуг на 1':slug==='copper-penny'?'Встать · не падаете снова до конца хода':'Временные заряды посоха до конца хода';
        if (slug === 'copper-penny') act.syntheticEffect = {
          name: 'Медная монетка · защита от падения', img: item.img, slug: 'lodge-copper-penny',
          description: html, level: card.level, duration: { value: 0, unit: 'rounds', expiry: 'turn-end' },
          rules: [{ key: 'Immunity', type: 'prone' }],
        };
      }
      if(slug.startsWith('potion-of-disguise-')||slug==='time-shield-potion'){
        const mask=slug.startsWith('potion-of-disguise-');
        const timerUnit=mask?'hours':'rounds';
        act.name=mask?'Маскировка · 2d12 ч':'Остановка времени · 2d4 раунда';
        act.roll={kind:'damage',damageType:'untyped',formula:mask?'2d12':'2d4',timerUnit,plainLabel:'длительность',
          checkHint:mask?'Срок в часах. При Поиске прибавьте к КС Обмана 4 и учтите уровень даже без обучения.':'Срок в раундах. Персонаж не может действовать и его нельзя выбрать целью. Условия возвращения разыграйте по карточке.'};
        act.effectUuid=null;act.spellUuid=null;act.save=null;
        act.syntheticEffect={name:item.name,img:item.img,slug:'lodge-'+slug,level:card.level,description:html,rules:[],duration:{unit:timerUnit,value:1}};
      }
      if(slug==='bloodhammer-reserve'||slug==='antivenom-potion'){
        const form=slug==='bloodhammer-reserve';
        act.name=form?'Определить звериную форму':'Чистая проверка · КС 10';
        act.roll={kind:'damage',damageType:'untyped',formula:form?'1d10':'1d20',plainLabel:act.name,
          checkHint:form?'1 — обезьяна, 2 — медведь, 3 — бык, 4 — пёс, 5 — кошка, 6 — олень, 7 — лягушка, 8 — акула, 9 — змея. На 10 перебросьте кубик без новой дозы.':'При 10 и выше прекратите продолжительный урон ядом. В течение минуты учитывайте +1 к Стойкости против получения такого урона.'};
        act.save=null;
      }
      if(slug.startsWith('affliction-suppressant-')||slug==='dragonfly-fulu'||slug==='look-me-not'){
        const elixir=slug.startsWith('affliction-suppressant-'), jump=slug==='dragonfly-fulu';
        const value=elixir?1+['lesser','moderate','greater','major'].indexOf(slug.split('-').at(-1)!):2;
        act.effectUuid=null;act.roll=null;act.save=null;act.allowAllyTarget=elixir;
        act.name=elixir?'Против недугов · +'+value:(jump?'Прыжки · +2':'Финт · +2');
        act.syntheticEffect={name:item.name,img:item.img,slug:'lodge-'+slug,level:card.level,description:html,
          duration:{unit:'minutes',value:elixir?10:1},
          rules:[{key:'FlatModifier',selector:elixir?'saving-throw':jump?'athletics':'deception',type:elixir?'item':'status',value,
            predicate:elixir?['item:trait:affliction']:jump?[{or:['action:high-jump','action:long-jump']}]:['action:feint']}]};
      }
      if(slug.startsWith('sanguine-mutagen-'))act.roll=null;
      // Чистые эффекты зрения, чувств, сопротивлений, состояний и движений.
      if (slug === 'cats-eye-elixir') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Зрение кошки (1 мин · без проверки по Скрытым, КС 5 по Спрятанным)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-cats-eye-elixir', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      if (slug.startsWith('blood-sight-elixir-')) {
        const precise = slug.endsWith('-greater') || slug.endsWith('-major');
        const minutes = slug.endsWith('-lesser') ? 10 : 60;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Кровавый взор (${precise ? 'точное' : 'неточное'}, 60 фт)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: minutes },
          rules: [{ key: 'Sense', selector: 'bloodsight', acuity: precise ? 'precise' : 'imprecise', range: 60 }],
        };
      }
      if (slug.startsWith('insight-coffee-')) {
        const bonus = slug.endsWith('-moderate') ? 3 : 2;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Кофе озарения (+${bonus} к Вспоминанию информации · Страт. удар d8)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'skill-check', type: 'item', value: bonus, predicate: ['action:recall-knowledge'] }],
        };
      }
      if (slug.startsWith('addiction-suppressant-')) {
        const bonus = slug.endsWith('-major') ? 4 : slug.endsWith('-greater') ? 3 : slug.endsWith('-moderate') ? 2 : 1;
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = `Подавить зависимость (+${bonus} к Стойкости на 1 день)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'days', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'fortitude', type: 'item', value: bonus, predicate: ['item:trait:addiction'] }],
        };
      }
      if (slug.startsWith('vaccine-')) {
        const durUnit = slug.endsWith('-minor') ? 'hours' : slug.endsWith('-lesser') ? 'days' : 'days';
        const durVal = slug.endsWith('-minor') ? 1 : slug.endsWith('-lesser') ? 1 : 7;
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = `Вакцина (+2 против болезней, иммунитет к выбранному штамму ≤ ${card.level} ур.)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: durUnit, value: durVal },
          rules: [{ key: 'FlatModifier', selector: 'saving-throw', type: 'item', value: 2, predicate: ['item:trait:disease'] }],
        };
      }
      if (slug === 'warding-element-draught') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Защита от стихии (+1 к КБ и спасброскам против элементалей, 10 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-warding-element-draught', level: card.level, description: html,
          duration: { unit: 'minutes', value: 10 },
          rules: [
            { key: 'FlatModifier', selector: 'ac', type: 'item', value: 1, predicate: ['origin:trait:elemental'] },
            { key: 'FlatModifier', selector: 'saving-throw', type: 'item', value: 1, predicate: ['origin:trait:elemental'] },
          ],
        };
      }
      if (slug === 'mutagenic-renovator') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Мутагенный восстановитель (сопротивление 5, переключается от урона)';
        act.syntheticEffect = {
          name: 'Мутагенный восстановитель (огонь 5)', img: item.img, slug: 'lodge-mutagenic-renovator', level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'Resistance', type: 'fire', value: 5 }],
        };
      }
      if (slug === 'infiltrators-elixir') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Маскировка лазутчика (+4 к Обману, 10 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-infiltrators-elixir', level: card.level, description: html,
          duration: { unit: 'minutes', value: 10 },
          rules: [{ key: 'FlatModifier', selector: 'deception', type: 'status', value: 4, predicate: ['action:impersonate'] }],
        };
      }
      if (slug === 'empaths-cordial') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Радушный эмпат (+1 к Распознаванию намерений, +2 к чтению эмоций, 1 ч)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-empaths-cordial', level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'perception', type: 'item', value: 1, predicate: ['action:sense-motive'] }],
        };
      }
      if (slug === 'potion-of-undetectability') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Необнаруживаемость и невидимость (10 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-potion-of-undetectability', level: card.level, description: html,
          duration: { unit: 'minutes', value: 10 },
          rules: [{ key: 'GrantItem', uuid: INVISIBLE_CONDITION_UUID, inMemoryOnly: true }],
        };
      }
      if (slug === 'potion-of-leaping' || slug.startsWith('leapers-elixir-')) {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = slug === 'potion-of-leaping' ? 'Прыгучесть (1 мин · усиленный прыжок)' : 'Прыжок без разбега за 1 действие (1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 }, rules: [],
        };
      }
      if (slug === 'hovering-potion') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Парение (5 мин · 10 фт вверх/вниз за Шаг)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-hovering-potion', level: card.level, description: html,
          duration: { unit: 'minutes', value: 5 }, rules: [],
        };
      }
      if (slug.startsWith('cooling-elixir-') || slug.startsWith('witchwarg-elixir-')) {
        const isCold = slug.startsWith('witchwarg-elixir-');
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = `Защита от ${isCold ? 'холода' : 'жары'} окружающей среды (24 ч)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'hours', value: 24 }, rules: [],
        };
      }
      if (slug.startsWith('winterstep-elixir-')) {
        const dur = slug.endsWith('-minor') ? { unit: 'minutes' as const, value: 1 } : slug.endsWith('-lesser') ? { unit: 'minutes' as const, value: 10 } : slug.endsWith('-moderate') ? { unit: 'hours' as const, value: 1 } : { unit: 'hours' as const, value: 8 };
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Зимний шаг (игнор льда и снега)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html, duration: dur, rules: [] };
      }
      if (slug.startsWith('olfactory-obfuscator-')) {
        const dur = slug.endsWith('-greater') ? { unit: 'hours' as const, value: 8 } : { unit: 'minutes' as const, value: 10 };
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Поглотитель запахов (+4 к Скрытности против чутья)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: dur,
          rules: [{ key: 'FlatModifier', selector: 'stealth', type: 'item', value: 4, predicate: ['sense:scent'] }],
        };
      }
      if (slug === 'oil-of-skating') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Масло скольжения (+10 фт скорости, 1 ч)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-oil-of-skating', level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'land-speed', type: 'status', value: 10 }],
        };
      }
      if (slug === 'aroma-concealer') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Маскировка запахов (+2 к Скрытности от чутья, 1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-aroma-concealer', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'stealth', type: 'item', value: 2, predicate: ['sense:scent'] }],
        };
      }
      if (slug.startsWith('lockpickers-oil')) {
        const val = slug.endsWith('-major') ? 3 : slug.endsWith('-greater') ? 2 : 1;
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = `Масло взломщика (+${val} к Воровству, 1 мин)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'thievery', type: 'status', value: val, predicate: ['action:pick-a-lock'] }],
        };
      }
      if (slug === 'oil-of-mending') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Починить повреждённый щит или вещь (до 10 ОЗ)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-oil-of-mending', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      if (slug === 'anticorrosion-oil') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Антикоррозийная защита предмета (24 ч · ½ урона кислотой)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-anticorrosion-oil', level: card.level, description: html, duration: { unit: 'hours', value: 24 }, rules: [] };
      }
      if (slug === 'antimagic-oil') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Антимагия на доспех (1 мин · подавление магии ≤ 8 ранга)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-antimagic-oil', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      if (slug === 'anointing-oil' || slug === 'anointing-oil-greater') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Елей помазания (24 ч · против нежити)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'hours', value: 24 }, rules: [],
        };
      }
      if (slug === 'bloodhammer-reserve-select' || slug === 'bloodhammer-reserve-black-label') {
        const temp = slug.endsWith('-black-label') ? 20 : 10;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Звериный облик (+${temp} врем. ОЗ)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: 10 },
          rules: [{ key: 'TempHP', value: temp }],
        };
      }
      if (slug.startsWith('tentacle-potion-')) {
        const hours = slug.endsWith('-greater') ? 24 : slug.endsWith('-moderate') ? 8 : 1;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Эктоплазменное щупальце (${hours} ч)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'hours', value: hours },
          rules: slug.endsWith('-greater')
            ? [{ key: 'Strike', label: 'Щупальце', category: 'unarmed', damage: { base: { dice: 1, die: 'd6', damageType: 'bludgeoning' } }, traits: ['sweep'] }]
            : [],
        };
      }
      if (slug === 'elsies-excellent-bottled-vim') {
        act.effectUuid = null; act.roll = null; act.save = null; act.allowAllyTarget = true;
        act.name = 'Напиток Элси (ослабить 1 состояние на 8 ч)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-elsies-vim', level: card.level, description: html, duration: { unit: 'hours', value: 8 }, rules: [] };
      }
      if (slug === 'baleblood-draft') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Вязкая кровь (1 мин · удвоение срока следующего эликсира)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-baleblood-draft', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      if (slug === 'quenching-potion') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Утолить продолжительный урон (огонь/кислота/яд/пустота) и доп. Стойкость против яда';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-quenching-potion', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'enigma-sight-potion') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Загадочное зрение (4 раунда)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-enigma-sight-potion', level: card.level, description: html,
          duration: { unit: 'rounds', value: 4 }, rules: [],
        };
      }
      if (slug === 'potion-of-grounding') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Заземление (1 мин · реакция на электрический удар по союзнику)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-potion-of-grounding', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 }, rules: [],
        };
      }
      if (slug === 'potion-of-shared-life') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Общая жизнь (1 мин · связь двух героев)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-potion-of-shared-life', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      if (slug === 'djezet-dose') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Доза джезета (Дальнее/Широкое заклинание на след. действие)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-djezet-dose', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'quickpatch-glue') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Клей-минута (1 мин · временная починка поломки)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-quickpatch-glue', level: card.level, description: html, duration: { unit: 'minutes', value: 1 }, rules: [] };
      }
      // Талисманы и фулу с прямыми эффектами .
      if (slug === 'goblin-eye-orb') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Отменить чистую проверку видимости (1 удар)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-goblin-eye-orb', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'emergency-eye') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Временное зрение (до конца следующего хода)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-emergency-eye', level: card.level, description: html, duration: { unit: 'rounds', value: 1, expiry: 'turn-end' }, rules: [] };
      }
      if (slug === 'snapleaf') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Невидимость и мягкое падение (1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-snapleaf', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'GrantItem', uuid: INVISIBLE_CONDITION_UUID, inMemoryOnly: true }],
        };
      }
      if (slug === 'peachwood-talisman') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Защита от внезапной атаки нежити (1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-peachwood-talisman', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 }, rules: [],
        };
      }
      if (slug === 'blessed-ampoule') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Духовный урон на 1 удар';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-blessed-ampoule', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'alchemists-damper' || slug === 'silver-tripod') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Снять штраф отдачи оружия';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'rounds', value: 1 }, rules: [],
        };
      }
      if (slug.startsWith('snipers-bead')) {
        const inc = slug.endsWith('-major') ? 6 : slug.endsWith('-greater') ? 4 : 2;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Без штрафа дальности (до ${inc}-го отрезка)`;
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-snipers-bead', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'grudgestone' || slug === 'grudgestone-greater') {
        const val = slug.endsWith('-greater') ? 2 : 1;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Камень обиды (+${val} урона по отмеченной цели, 1 мин)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'damage', value: val, predicate: ['target:mark:grudgestone'] }],
        };
      }
      if (slug === 'gallows-tooth' || slug === 'jade-bauble') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Враги Врасплох (до вашего следующего хода)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'rounds', value: 1 }, rules: [],
        };
      }
      if (slug === 'dragonbone-arrowhead') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Возврат метательного оружия (до конца хода)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-dragonbone-arrowhead', level: card.level, description: html, duration: { unit: 'rounds', value: 1, expiry: 'turn-end' }, rules: [] };
      }
      if (slug.startsWith('indomitable-keepsake')) {
        const red = slug.endsWith('-major') ? 30 : slug.endsWith('-greater') ? 20 : 10;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Снизить доп. крит. урон огнестрела не более чем на ${red}`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'rounds', value: 1 }, rules: [],
        };
      }
      if (slug === 'fortifying-pebble') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Уменьшить урон по предмету на 10';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-fortifying-pebble', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'mending-lattice') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Отменить урон по вещи и полностью починить';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-mending-lattice', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug.startsWith('false-death-vial')) {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Остаться с 1 ОЗ и уйти (1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'GrantItem', uuid: INVISIBLE_CONDITION_UUID, inMemoryOnly: true }],
        };
      }
      if (slug === 'sanitizing-pin') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Смягчить крит. провал против яда/болезни';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-sanitizing-pin', level: card.level, description: html,
          duration: { unit: 'rounds', value: 1 }, rules: [],
        };
      }
      if (slug === 'three-bird-pinion' || slug === 'feather-step-stone' || slug === 'effervescent-ampoule') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = slug === 'three-bird-pinion' ? 'Парение над местностью (1 мин)' : slug === 'feather-step-stone' ? 'Шаг по трудной местности' : 'Ходьба по воде (до конца хода)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: slug === 'three-bird-pinion' ? { unit: 'minutes', value: 1 } : { unit: 'rounds', value: 1, expiry: 'turn-end' },
          rules: [],
        };
      }
      if (slug.startsWith('privacy-ward-fulu-')) {
        const bonus = slug.endsWith('-chamber') ? 2 : 1;
        const hours = slug.endsWith('-chamber') ? 24 : slug.endsWith('-room') ? 8 : 1;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = `Оберег приватности (+${bonus} к Скрытности от внешнего наблюдателя, ${hours} ч)`;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'hours', value: hours },
          rules: [{ key: 'FlatModifier', selector: 'stealth', type: 'item', value: bonus, predicate: ['privacy-ward'] }],
        };
      }
      if (slug === 'ghostbane-fulu') {
        act.effectUuid = card.effects?.[0] ?? null;
        act.name = 'Против бестелесной цели (1 мин · призрачное касание)';
      }
      if (slug === 'rebound-fulu') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Возврат урона при блоке щитом (не выше твёрдости щита)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-rebound-fulu', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'fulu-of-the-drunken-monkey') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Пьяная обезьяна (+2 против алкоголя и ядов, 1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-drunken-monkey', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'fortitude', type: 'status', value: 2, predicate: ['item:trait:poison'] }],
        };
      }
      if (slug === 'fulu-of-the-stoic-ox') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Стойкий бык (+2 против болезни, 1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-stoic-ox', level: card.level, description: html,
          duration: { unit: 'minutes', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'fortitude', type: 'status', value: 2, predicate: ['item:trait:disease'] }],
        };
      }
      if (slug === 'restful-sleep-fulu') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Спокойный сон (1 ч · +2 против ментального во сне, ×2 лечение отдыха)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-restful-sleep-fulu', level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'FlatModifier', selector: 'will', type: 'status', value: 2, predicate: ['item:trait:mental'] }],
        };
      }
      if (slug === 'fulu-of-concealment') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Скрывающий круг (1 ч · невидимость для выбранного вида)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-fulu-of-concealment', level: card.level, description: html,
          duration: { unit: 'hours', value: 1 },
          rules: [{ key: 'GrantItem', uuid: INVISIBLE_CONDITION_UUID, inMemoryOnly: true }],
        };
      }
      if (slug === 'fear-gem') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = 'Самоцвет страха · ближний удар (Испуг 1, крит 2)';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-fear-gem', level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'iron-cudgel' || slug === 'iron-equalizer') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = slug === 'iron-cudgel' ? 'Железная дубина · Мощный удар' : 'Железный балансир · Верный удар';
        act.syntheticEffect = { name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html, duration: { unit: 'rounds', value: 1 }, rules: [] };
      }
      if (slug === 'chain-of-stars') {
        act.effectUuid = null; act.save = null;
        act.name = 'Три сюрикена силы (2d4 силы за каждый, +1 разящий)';
        act.roll = { kind: 'damage', damageType: 'force', formula: '2d4', checkHint: 'Выполните 3 отдельные атаки сюрикенами силы (+1 разящий).' };
      }
      if (slug.startsWith('beetle-gel') || slug.startsWith('serpent-oil-') || slug.startsWith('oil-of-dynamism')) {
        const isBeetle = slug.startsWith('beetle-gel');
        const minutes = isBeetle ? 10 : 1;
        act.effectUuid = null; act.roll = null; act.save = null;
        act.name = isBeetle ? 'Превратить предмет в жука (10 мин)' : slug.startsWith('serpent-oil-') ? 'Превратить предмет в змею (1 мин)' : 'Оживить предмет (1 мин)';
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: { unit: 'minutes', value: minutes }, rules: [],
        };
      }
      if (slug === 'persistent-lodestone' || slug === 'retrieval-prism' || slug === 'retrieval-prism-greater' || slug === 'liquid-gold' || slug === 'liquid-gold-greater' || slug === 'adaptive-cogwheel' || slug === 'taljjae-tassel' || slug === 'golden-spur' || slug.startsWith('golden-branding-iron') || slug === 'mad-mammoths-juke' || slug === 'conrasu-coin-bythos' || slug === 'runescribed-disk' || slug === 'peacemaker') {
        act.effectUuid = null; act.roll = null; act.save = null;
        act.syntheticEffect = {
          name: item.name, img: item.img, slug: 'lodge-' + slug, level: card.level, description: html,
          duration: slug.startsWith('golden-branding-iron') ? { unit: 'hours', value: 1 } : { unit: 'rounds', value: 1 },
          rules: [],
        };
      }
      // Упомянутое в описании состояние может относиться к цели, а не к владельцу.
      if (/^(elsies-excellent-bottled-vim|anointing-oil)/.test(slug) && act.syntheticEffect)
        act.syntheticEffect.rules = [];
      if(slug==='sure-step-potion' && act.syntheticEffect)
        act.syntheticEffect.rules=[{key:'FlatModifier',selector:'acrobatics',type:'item',value:1,predicate:['action:balance']}];
      if(slug==='immovable-potion' && act.syntheticEffect)
        act.syntheticEffect.rules=[{key:'GrantItem',uuid:'Compendium.pf2e.conditionitems.Item.eIcWbB5o3pP6OIMe',inMemoryOnly:true}];
      if(slug==='mind-swap-potion'){
        act.effectUuid=null;act.spellUuid=null;
        act.syntheticEffect={name:'Вторая половина · '+item.name,img:item.img,slug:'lodge-'+slug,level:card.level,description:html,
          rules:[],duration:{unit:'minutes',value:1}};
      }
      if(slug==='elysian-dew'){
        if(item.actor?.traits?.has?.('unholy'))act.effectUuid=null;
        else {act.save=null;act.effectUuid=card.effects?.[0]??null;}
      }
      if(slug.startsWith('life-boosting-oil-')){
        act.effectUuid=null;act.roll=null;act.allowAllyTarget=true;
        act.name='Нанести · исцеление начнётся при первом уроне в течение 8 часов';
        act.syntheticEffect={name:item.name,img:item.img,slug:'lodge-wait-'+slug,level:card.level,description:html,rules:[],duration:{unit:'hours',value:8}};
      }
      if(slug.startsWith('elixir-of-the-peaks-')){
        const tier=slug.split('-').at(-1);
        const value=tier==='lesser'?1:tier==='moderate'?2:3;
        act.syntheticEffect={name:item.name,img:item.img,slug:'lodge-'+slug,level:card.level,description:html,
          duration:tier==='lesser'?{unit:'hours',value:1}:{unit:'days',value:tier==='major'?7:1},
          rules:[{key:'FlatModifier',selector:'athletics',type:'item',value,predicate:[{or:['action:climb','action:high-jump','action:long-jump']}]},
            {key:'FlatModifier',selector:'saving-throw',type:'item',value,predicate:['environment:high-altitude']}]};
        act.name='Выпить в горах · +'+value+' к лазанию и прыжкам';
        act.effectUuid=null;
      }
      if(slug.startsWith('metabolism-booster-') || slug.startsWith('numbing-tonic-')){
        const tonic=slug.startsWith('numbing-tonic-');
        const grade=['lesser','moderate','greater','major'].indexOf(slug.split('-').at(-1)!);
        const rules:Json[]=tonic?[{key:'TempHP',events:{onCreate:true,onTurnStart:true},value:card.temporary}]:[
          {key:'Resistance',type:'magical',value:(grade+1)*5},
          grade===0?{key:'FlatModifier',selector:'spell-damage',value:1,damageType:'force',predicate:['item:trait:attack']}:
          {key:'DamageDice',selector:'spell-damage',diceNumber:grade===3?2:1,dieSize:grade===1?'d4':'d6',damageType:'force',predicate:['item:trait:attack']}
        ];
        act.roll=null;act.effectUuid=null;act.save=null;act.allowAllyTarget=true;
        act.syntheticEffect={name:item.name,img:item.img,slug:(!tonic&&grade>=2?'lodge-dose-':'lodge-')+slug,level:card.level,description:html,rules,duration:{unit:'minutes',value:1}};
      }
      if(slug==='greengut') {
        act.roll={kind:'damage',formula:'18d6',damageType:'poison'};
        act.save={statistic:'fortitude',dc:40,basic:true,selfConditions:[],outcomes:{failure:{conditions:[{slug:'sickened',value:1}],effectUuids:[]},criticalFailure:{conditions:[{slug:'sickened',value:2}],effectUuids:[]}}};
      }
    }
  }

  // Запасная активация для расходников без явного блока Activate (талисманы, гаджеты, фулу, катализаторы и пр.),
  // чтобы кнопка «Использовать и списать 1 шт.» в карточке работала для всех расходников (аудит v0.4.2).
  if (
    list.length === 0 &&
    item.type === 'consumable' &&
    !['scroll', 'wand', 'ammo', 'toolkit'].includes(category) &&
    !(category === 'poison' && /(?:Стадия|Stage)\s*1\b|Испытание\s*:|Saving Throw\s*:/i.test(html))
  ) {
    const baseTraits: string[] = Array.isArray(item.system?.traits?.value) ? [...item.system.traits.value] : [];
    list.push({
      activationId: 'consume-0',
      name: String(item.name ?? 'Использовать'),
      glyph: parseGlyph(html),
      traits: baseTraits,
      frequency: null,
      effectUuid: null,
      durationOverride: null,
      syntheticEffect: null,
      spellUuid: null,
      spellRank: null,
      roll: null,
      save: null,
      lightToggle: null,
      description: html,
    });
  }

  // Активации рун свойства на оружии или доспехе.
  const propRunes: string[] = Array.isArray(item.system?.runes?.property) ? [...item.system.runes.property] : [];
  const runes=item.system?.runes;
  if(runes?.potency===4)propRunes.push('mythic-'+item.type+'-potency');
  if(runes?.striking===4)propRunes.push('mythic-striking');
  if(runes?.resilient===4)propRunes.push('mythic-resilient');
  for (const runeKey of propRunes) {
    const runeCard=combatCard(runeKey);
    if(/^(lesser|moderate|greater)Dread$/.test(runeKey) && runeCard?.checks?.[0]){
      const hold={conditions:[{slug:'frightened',value:1}],effectUuids:[]};
      list.push({...base,activationId:'rune-'+runeKey+'-end',name:runeCard.name+' · в конце хода врага, если испуг снизился с 1 до 0',
        traits:['fear'],glyph:null,description:'Только если испуганный враг в пределах 30 футов видит владельца. При провале верните «Испуган 1».',
        save:{...runeCard.checks[0],selfConditions:[],outcomes:{failure:hold,criticalFailure:hold}}});
      continue;
    }
    const runeUuid = runeCard?.activate ? runeCard.uuid : RUNE_ACTIVATION_UUIDS[runeKey];
    if (!runeUuid) continue;
    const runeDoc = G.fromUuidSync?.(runeUuid);
    if (!runeDoc) continue;
    if (runeDoc.type === 'action') {
      const parsed = parseFromActionDoc(runeDoc, `rune-${runeKey}`);
      if (!parsed.effectUuid && SPECIFIC_RUNE_EFFECTS[runeKey]) parsed.effectUuid = SPECIFIC_RUNE_EFFECTS[runeKey]!;
      list.push(parsed);
    } else {
      const html = String(runeDoc.system?.description?.value ?? '');
      const parsedList = parseFromDescription(runeDoc, html, `rune-${runeKey}-`, true);
      if (SPECIFIC_RUNE_EFFECTS[runeKey]) {
        for (const p of parsedList) p.effectUuid ??= SPECIFIC_RUNE_EFFECTS[runeKey]!;
      }
      if(!parsedList.length && runeCard?.activate)parsedList.push({...base,name:runeCard.name,description:html,activationId:'rune-'+runeKey+'-0',frequency:parseFrequency(html)});
      if(runeKey==='deathless' && parsedList.length){
        const first=parsedList[0]!;
        parsedList.splice(0,parsedList.length,...['doomed','wounded'].map(condition=>({
          ...first,activationId:first.activationId+'-'+condition,frequencyKey:first.activationId,
          name:condition==='doomed'?'Снизить «Обречён» на 1':'Снизить «Ранен» на 1',
          effectUuid:null,spellUuid:null,roll:null,save:null,syntheticEffect:null
        })));
      }
      if(runeKey==='safeguarding' && parsedList.length){
        const first=parsedList[0]!;
        const variants=[['mental','ментальному'],['poison','яду'],['spirit','духовному']].map(([type,label])=>({
          ...first,activationId:first.activationId+'-'+type,frequencyKey:first.activationId,
          name:'Сопротивление 5 · '+label,effectUuid:null,spellUuid:null,roll:null,save:null,
          syntheticEffect:{name:runeDoc.name,img:runeDoc.img,slug:'lodge-safeguarding',level:runeDoc.level,description:html,
            duration:{unit:'minutes' as const,value:10},rules:[{key:'Resistance',type,value:5}]}
        }));
        parsedList.splice(0,parsedList.length,...variants);
      }
      for(const activation of parsedList) {
        if(/^(greater|major)?sunweave$/i.test(runeKey)){
          const hint='Впишите лучший итог как инициативу по Восприятию.';
          activation.name='Инициатива · лучший из двух бросков';
          activation.roll={kind:'damage',formula:'2d20kh',damageType:'untyped',checkHint:hint,
            skillCheck:{fortune:true,statistic:'perception',action:'initiative',title:'Инициатива по Восприятию',hint}};
          activation.save=null;activation.effectUuid=null;activation.syntheticEffect=null;
        }
        if(runeKey==='sizeChanging'){
          const spell=G.fromUuidSync?.(activation.spellUuid);
          const variant=spell?.slug??spell?.system?.slug;
          if(variant==='enlarge'||variant==='shrink'){
            activation.syntheticEffect=null;
            activation.effectUuid='Compendium.pf2e.spell-effects.Item.'+(variant==='shrink'?'LXf1Cqi1zyo4DaLv':'sPCWrhUHqlbGhYSD');
            activation.durationOverride=null;
          }
        }
        const counter=counteractRoll(runeKey);
        const absorbing=/^(greater)?(acid|cold|electricity|fire)Absorbing$/i.exec(runeKey);
        if(absorbing){
          activation.roll={kind:'damage',formula:absorbing[1]?'4d6':'2d6',damageType:absorbing[2]!.toLowerCase()};
          activation.name='После накопления энергии · ответ на удар вблизи';
        }
        if(['greaterFanged','majorFanged','truddsStrength','greaterTruddsStrength'].includes(runeKey)){
          const clan=/trudds/i.test(runeKey);
          const rules:Json[]=clan?
            [{key:'FlatModifier',selector:'ac',value:runeKey==='greaterTruddsStrength'?2:1,type:'status'}]:
            [{key:'FlatModifier',selector:'land-speed',value:runeKey==='majorFanged'?10:5,type:'item'},
              {key:'Sense',selector:'low-light-vision'},...(runeKey==='majorFanged'?[{key:'Sense',selector:'scent',range:30,acuity:'imprecise'}]:[])];
          activation.effectUuid=null;
          activation.allowAllyTarget=clan;
          if(clan)activation.name='Защита союзника в пределах 10 футов · остальных союзников учтите отдельно';
          activation.syntheticEffect={name:runeDoc.name,img:runeDoc.img,slug:clan?'lodge-trudd':'lodge-fanged',level:runeDoc.level,
            description:html,rules,duration:clan?{unit:'minutes',value:1}:{unit:'unlimited',value:-1}};
        }
        if(counter){activation.roll=counter;activation.spellUuid=null;activation.name='Противодействие · '+counter.formula;}
        if(runeKey==='winged'||runeKey==='greaterWinged'){
          activation.effectUuid=null;
          activation.syntheticEffect={name:runeDoc.name,img:runeDoc.img,slug:'lodge-winged',level:runeDoc.level,description:html,
            duration:runeKey==='winged'?{unit:'minutes',value:5}:{unit:'unlimited',value:-1},
            rules:[{key:'BaseSpeed',selector:'fly',value:Math.min(25,Number(item.actor?.system.attributes.speed?.total??25))}]};
        }
        const check=runeCard?.checks?.[0];
        if(check && /^(greaterHauling|hauling|vorpal|pacifying|swarming|kolssOath|greaterKolssOath)$/.test(runeKey)){
          activation.save??={...check,selfConditions:[],outcomes:{}};
          if(runeKey==='swarming'){
            activation.roll={kind:'damage',formula:String(2*Number(item.system.damage.dice??1)),damageType:item.system.damage.damageType};
            activation.save.cloud=30;activation.save.shape='cone';
          }
          if(/kolssOath/i.test(runeKey) && runeCard?.damages?.[0])activation.roll={kind:'damage',formula:runeCard.damages[0].formula,damageType:'mental'};
          if(/hauling/i.test(runeKey))activation.name='При провале переместите цель на '+(runeKey==='greaterHauling'?10:5)+' футов';
          if(runeKey==='pacifying')activation.name='При провале −2 к атакам на 1 минуту, кроме несмертельных';
          if(runeKey==='vorpal')activation.name='Только при натуральной 20 · проверьте, может ли цель жить без головы';
        }
        activation.name=(runeCard?.name??runeDoc.name)+' · '+activation.name;
      }
      list.push(...parsedList);
    }
  }

  return list;
}

/** Все активации физических предметов актёра — для вкладок «Действия» (готовые) и «Инвентарь». */
export function actorActivations(actor: Any): ItemActivationView[] {
  const items:Any[]=[...(actor?.inventory?.contents??[]),...(actor?.itemTypes?.effect??[]).filter((i:Any)=>i.slug?.startsWith('lodge-dose-'))];
  const result: ItemActivationView[] = [];
  for (const item of items) {
    if (item.isIdentified === false) continue;
    const raws = rawActivationsOf(item);
    if (!raws.length) continue;
    const readyState = isActivationReady(item);
    const usesData = item.system?.uses;
    const hasItemUses = Number(usesData?.max ?? 0) > 0;
    const isConsumable = item.type === 'consumable';
    const qty = Number(item.quantity ?? item.system?.quantity ?? 1) || 0;
    const saved = (item.flags?.lodge?.activations ?? {}) as Record<string, { spent?: number }>;

    const slug = String(item.slug ?? item.system?.slug ?? '');
    const beadTable = NECKLACE_BEADS[slug] ?? null;
    const savedBeads = (item.flags?.lodge?.beadUses ?? null) as Record<string, number> | null;

    for (const raw of raws) {
      let uses: { value: number; max: number } | null = null;
      let exhausted = false;
      const beadKey = beadTable ? beadKeyOf(slug, raw) : null;
      if (beadKey && beadTable) {
        const max = beadTable[beadKey]!;
        const value = Math.max(0, Math.min(max, typeof savedBeads?.[beadKey] === 'number' ? savedBeads[beadKey]! : max));
        uses = { value, max };
        exhausted = value <= 0;
      } else if (hasItemUses) {
        const max = Number(usesData.max) || 1;
        const value = Math.max(0, Math.min(max, Number(usesData.value ?? max) || 0));
        uses = { value, max };
        exhausted = value <= 0 && (!isConsumable || qty <= 1);
      } else if (raw.frequency) {
        const freqKey = raw.frequencyKey ?? raw.activationId;
        const spent = Math.max(0, Number(saved[freqKey]?.spent ?? 0) || 0);
        const max = raw.frequency.max;
        uses = { value: Math.max(0, max - spent), max };
        exhausted = uses.value <= 0;
      } else if (isConsumable) {
        uses = { value: qty, max: Math.max(1, qty) };
        exhausted = qty <= 0;
      }

      const isDirectConsumable = isConsumable && !raw.frequency && !hasItemUses;
      const hasAutomation = Boolean(
        raw.roll ||
          raw.save ||
          raw.effectUuid ||
          raw.syntheticEffect ||
          raw.spellUuid ||
          raw.lightToggle ||
          raw.drugAffliction,
      );
      const needsConfirm = isConsumable && (!hasAutomation || Boolean(raw.syntheticEffect && !raw.syntheticEffect.rules.length && !raw.roll && !raw.save && !raw.spellUuid));
      if(raw.activationId==='prime' && item.flags?.lodge?.primed)exhausted=true;

      result.push({
        itemId: item.id,
        activationId: raw.activationId,
        ...(combatCard(item)?.incapacitation?{incapacitationLevel:combatCard(item)!.level}:raw.activationId.startsWith('rune-vorpal-')?{incapacitationLevel:combatCard('vorpal')!.level}:{}),
        ...(needsConfirm?{confirmationText:raw.syntheticEffect?.slug.startsWith('lodge-dose-')?
          'В «Действиях» появятся временные возможности. Списать одну штуку?':
          raw.syntheticEffect?'Начнётся отсчёт времени. Остальное разыграйте по описанию.':'Списать одну штуку? Эффект разыграйте по описанию.'}:{}),
        itemName: item.name,
        name: raw.name,
        img: typeof item.img === 'string' && item.img ? item.img : null,
        glyph: raw.glyph,
        traits: raw.traits.filter((t) => !isClassTraitSlug(t)),
        frequency: raw.frequency?.label ?? null,
        uses,
        exhausted,
        ready: readyState.ready,
        readyHint: readyState.hint,
        effectUuid: raw.effectUuid,
        spellUuid: raw.spellUuid,
        spellRank: raw.spellRank,
        consumable: isDirectConsumable,
        ...(needsConfirm ? { needsConfirm: true } : {}),
        ...(raw.drugAffliction ? { drugAffliction: raw.drugAffliction } : {}),
        ...(raw.allowAllyTarget ? { allowAllyTarget: true } : {}),
        roll: raw.roll ?? null,
        save: raw.save ?? null,
        ...(raw.lightToggle ? { lightActive: isLightActivationActive(actor, item, raw.lightToggle) } : {}),
        description: raw.description,
      });
    }
  }
  return result;
}

/** Обогащает активации предметов полными боевыми метаданными встроенных заклинаний (Блок 3.1). */
export async function actorActivationsAsync(actor: Any): Promise<ItemActivationView[]> {
  const views = actorActivations(actor);
  for (const view of views) {
    if (!view.spellUuid || view.lightActive !== undefined) continue;
    const item = actor?.items?.get?.(view.itemId);
    if (!item) continue;
    try {
      const spellView = await buildItemSpellView(actor, item, view.spellUuid, view.spellRank, 0, 'activation', {
        blockHtml: view.description,
      });
      if (spellView) {
        view.spell = spellView;
        // Если встроенное заклинание боевое — не помечаем как пустой расходник без автоматики.
        if (spellView.hasCombatAction) delete view.needsConfirm;
      }
    } catch {
      // ignore invalid spell ref
    }
  }
  return views;
}

/** Активирует предмет: проверяет готовность и доступность использований, выполняет бросок, вешает эффект, тратит ресурс. */
export async function activateActorItem(
  actor: Any,
  itemId: string,
  activationId: string | null,
  worldTime: number,
  applyEffectFn: (
    target: Any,
    uuid: string,
    rank: number | null,
    origin: Any,
    duration?: ActivationDuration | null,
    originItem?: Any,
  ) => Promise<string | null>,
  target: Any = null,
  applySyntheticEffectFn?: (target: Any, spec: SyntheticEffectSpec, origin: Any, originItem?: Any) => Promise<string | null>,
  rollFn?: (roll: ActivationRollSpec, item: Any, receiver: Any) => Promise<{ cancelled?: boolean; result?: Any; note?: string | null; receiver?: Any }>,
): Promise<ActivationUseResult> {
  const item = actor.items.get(itemId);
  if (!item) throw new Error('Этого предмета у актёра уже нет');
  const itemName = String(item.name);
  const readyState = isActivationReady(item);
  if (!readyState.ready) throw new Error(readyState.hint ?? 'Предмет нельзя активировать сейчас');

  const raws = rawActivationsOf(item);
  if (!raws.length) throw new Error(`У предмета «${itemName}» нет активаций`);
  const chosen = activationId ? raws.find((r) => r.activationId === activationId) : raws[0];
  if(!chosen)throw new Error('Этой активации больше нет');

  // Световые переключаемые активации (Плащ сияния, фонари, Путеводный компас) включают/выключают свет без расхода зарядов.
  if (chosen.lightToggle) {
    const lt = chosen.lightToggle;
    const currentlyOn = isLightActivationActive(actor, item, lt);
    if (currentlyOn) {
      if (lt.option) {
        await actor.toggleRollOption?.(lt.domain || 'all', lt.option, item.id, false);
      }
      const toDelete = (actor.itemTypes?.effect ?? [])
        .filter((e: Any) => e.slug === lt.effectSlug || e.flags?.lodge?.lightItemId === item.id)
        .map((e: Any) => String(e.id));
      if (toDelete.length) await actor.deleteEmbeddedDocuments('Item', toDelete);
      return {
        itemName,
        activationName: chosen.name,
        effectApplied: null,
        spellUuid: null,
        spellRank: chosen.spellRank,
        consumed: false,
        note: `${itemName}: свет погашен`,
      };
    }
    if (lt.option) {
      await actor.toggleRollOption?.(lt.domain || 'all', lt.option, item.id, true);
    }
    const radiusLabel = lt.bright > 0 ? `яркий ${lt.bright} фт, тусклый ${lt.dim} фт` : `тусклый ${lt.dim} фт`;
    const effectName = `Свет: ${itemName} (${lt.bright > 0 ? `${lt.bright}/${lt.dim}` : `${lt.dim}`} фт)`;
    const existing = (actor.itemTypes?.effect ?? []).filter(
      (e: Any) => e.slug === lt.effectSlug || e.flags?.lodge?.lightItemId === item.id,
    );
    if (!existing.length) {
      await actor.createEmbeddedDocuments('Item', [
        {
          type: 'effect',
          name: effectName,
          img: (typeof item.img === 'string' && item.img) || 'systems/pf2e/icons/spells/light.webp',
          flags: {
            lodge: {
              lightItemId: item.id,
              ...(lt.option ? { lightToggleDomain: lt.domain || 'all', lightToggleOption: lt.option } : {}),
            },
          },
          system: {
            slug: lt.effectSlug,
            description: {
              value: `<p>Освещение от предмета «${itemName}»: ${radiusLabel}. Повторная активация предмета или удаление этого эффекта гасит свет.</p>`,
            },
            rules: lt.hasNativeLight ? [] : [{ key: 'TokenLight', value: { bright: lt.bright, dim: lt.dim } }],
            level: { value: chosen.spellRank ?? (Number(item.level ?? 1) || 1) },
            duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
            tokenIcon: { show: true },
            context: {
              origin: { actor: actor.uuid, token: null, item: item.uuid ?? null, spellcasting: null, rollOptions: [] },
              target: { actor: actor.uuid, token: null },
              roll: null,
            },
          },
        },
      ]);
    }
    return {
      itemName,
      activationName: chosen.name,
      effectApplied: effectName,
      spellUuid: null,
      spellRank: chosen.spellRank,
      consumed: false,
      note: `${itemName}: свет включён (${radiusLabel})`,
    };
  }

  const usesData = item.system?.uses;
  const hasItemUses = Number(usesData?.max ?? 0) > 0;
  const isConsumable = item.type === 'consumable';
  const qty = Number(item.quantity ?? item.system?.quantity ?? 1) || 0;
  const itemSlug = String(item.slug ?? item.system?.slug ?? '');
  const beadTable = NECKLACE_BEADS[itemSlug] ?? null;
  const beadKey = beadTable ? beadKeyOf(itemSlug, chosen) : null;
  const freqKey = chosen.frequencyKey ?? chosen.activationId;

  if (beadKey && beadTable) {
    const savedBeads = (item.flags?.lodge?.beadUses ?? {}) as Record<string, number>;
    const cur = typeof savedBeads[beadKey] === 'number' ? savedBeads[beadKey]! : beadTable[beadKey]!;
    if (cur <= 0) throw new Error(`Бусины «${chosen.name}» закончились`);
  } else if (hasItemUses) {
    const max = Number(usesData.max) || 1;
    const current = Number(usesData.value ?? max) || 0;
    if (current <= 0) throw new Error(`У «${itemName}» закончились использования`);
  } else if (chosen.frequency) {
    const saved = (item.flags?.lodge?.activations ?? {}) as Record<string, { spent?: number }>;
    const spent = Number(saved[freqKey]?.spent ?? 0) || 0;
    if (spent >= chosen.frequency.max) throw new Error(`Активация «${chosen.name}» уже потрачена (${chosen.frequency.label})`);
  } else if (isConsumable && qty <= 0) {
    throw new Error(`«${itemName}» закончился`);
  }

  let receiver = target ?? actor;
  let rollResult: Any = undefined;
  let rollNote: string | null = null;
  if(item.slug?.startsWith('ruby-capacitor')){
    const staff=actor.items.get(item.flags?.lodge?.gearHost);
    if(!staff||activePreparedStaffId(actor)!==staff.id)throw Error('Прикрепите талисман к подготовленному посоху');
    const extra=item.slug.endsWith('major')?5:item.slug.endsWith('greater')?3:1;
    const available=temporaryStaffCharges(staff);
    await staff.update({'flags.lodge.rubyCharges':{value:available+extra,until:Number(G.game.time.worldTime)+6}});
    rollNote=staff.name+' · временные заряды до конца хода '+available+' → '+(available+extra);
  }
  if(item.slug==='lion-badge'||item.slug==='copper-penny'){
    const fear=item.slug==='lion-badge',key=fear?'frightened':'prone';
    const current=actor.getCondition(key);
    if(!current||current.isLocked)throw Error(fear?'Нет испуга, который можно уменьшить':'Герой уже на ногах или не может встать');
    const before=current.value;
    await actor.decreaseCondition(key);
    rollNote=fear?'Испуг '+before+' → '+(actor.getCondition(key)?.value??0):'Герой встал. До конца этого хода не может снова упасть ничком.';
  }
  if(chosen.activationId.startsWith('rune-deathless-')){
    const condition=chosen.activationId.endsWith('-doomed')?'doomed':'wounded';
    const current=actor.getCondition(condition);
    if(!current?.value||current.isLocked)throw Error('Нужное состояние отсутствует или защищено от изменения');
    const before=current.value;
    await actor.decreaseCondition(condition);
    rollNote=chosen.name+' · '+before+' → '+(actor.getCondition(condition)?.value??0);
  }
  if (chosen.roll && rollFn) {
    const outcome = await rollFn(chosen.roll, item, receiver);
    if (outcome?.cancelled) {
      return {
        itemName,
        activationName: chosen.name,
        effectApplied: null,
        spellUuid: chosen.spellUuid,
        spellRank: chosen.spellRank,
        consumed: false,
        cancelled: true,
      };
    }
    if (outcome?.receiver) receiver = outcome.receiver;
    rollResult = outcome?.result;
    if(chosen.roll.timerUnit && chosen.syntheticEffect && Number(rollResult?.total)>0)
      chosen.syntheticEffect.duration={unit:chosen.roll.timerUnit,value:Number(rollResult.total)};
    rollNote = outcome?.note ?? null;
  }

  // Специальные реальные действия при активации (недуги, починка, извлечение, ослабление состояния, удвоение срока).
  const itemSlugNow = String(item.slug ?? item.system?.slug ?? '');
  if (itemSlugNow === 'elixir-of-rejuvenation') {
    const affs = receiver.flags?.lodge?.afflictions ?? [];
    const kept = affs.filter((a: Any) => (Number(a?.level ?? 0) || 0) > 20);
    if (kept.length !== affs.length) {
      await receiver.update({ 'flags.lodge.afflictions': kept });
      const removed = affs.length - kept.length;
      rollNote = [rollNote, `Снято недугов (≤ 20 ур.): ${removed}`].filter(Boolean).join(' · ');
    }
  }
  if (itemSlugNow === 'elsies-excellent-bottled-vim') {
    for (const cSlug of ['clumsy', 'enfeebled', 'sickened', 'stupefied']) {
      const cond = receiver.getCondition?.(cSlug);
      if (cond && !cond.isLocked && (Number(cond.value) || 0) > 0) {
        await receiver.decreaseCondition(cSlug);
        rollNote = [rollNote, `Ослаблено состояние «${cond.name}» на 1 (до 8 ч)`].filter(Boolean).join(' · ');
        break;
      }
    }
  }
  if (itemSlugNow === 'quickpatch-glue') {
    const brokenWand = (receiver.inventory?.contents ?? []).find((w: Any) => w.flags?.lodge?.wandBroken);
    if (brokenWand) {
      await brokenWand.update({ 'flags.lodge.-=wandBroken': null });
      rollNote = [rollNote, `Временно скреплена «${brokenWand.name}» (1 мин)`].filter(Boolean).join(' · ');
    }
  }
  if (itemSlugNow === 'oil-of-mending' || itemSlugNow === 'mending-lattice') {
    const hostId = item.flags?.lodge?.gearHost;
    const targetShield = (hostId && receiver.items?.get?.(hostId)) || (receiver.itemTypes?.shield ?? []).find((s: Any) => Number(s.system?.hp?.value) < Number(s.system?.hp?.max));
    if (targetShield && typeof targetShield.system?.hp?.max === 'number') {
      const maxHp = Number(targetShield.system.hp.max);
      const curHp = Number(targetShield.system.hp.value ?? maxHp);
      const nextHp = itemSlugNow === 'mending-lattice' ? maxHp : Math.min(maxHp, curHp + 10);
      if (nextHp > curHp) {
        await targetShield.update({ 'system.hp.value': nextHp });
        rollNote = [rollNote, `ОЗ «${targetShield.name}»: ${curHp} → ${nextHp}`].filter(Boolean).join(' · ');
      }
    }
  }
  if (itemSlugNow === 'retrieval-prism' || itemSlugNow === 'retrieval-prism-greater' || itemSlugNow === 'liquid-gold' || itemSlugNow === 'liquid-gold-greater') {
    const targetItem = itemSlugNow.startsWith('liquid-gold')
      ? receiver.items?.get?.(item.flags?.lodge?.gearHost)
      : (receiver.inventory?.contents ?? []).find((it: Any) => it.system?.equipped?.carryType === 'stowed' || it.system?.equipped?.carryType === 'worn' && it.type === 'weapon');
    if (targetItem) {
      const patch: Record<string, unknown> = { 'system.equipped.carryType': 'held', 'system.equipped.handsHeld': 1 };
      if (itemSlugNow === 'liquid-gold-greater') patch['flags.lodge.-=unloaded'] = null;
      await targetItem.update(patch);
      rollNote = [rollNote, `В руку извлечено: «${targetItem.name}»`].filter(Boolean).join(' · ');
    }
  }
  if (item.type === 'consumable' && String(item.system?.category ?? '') === 'elixir' && itemSlugNow !== 'baleblood-draft') {
    const bale = (receiver.itemTypes?.effect ?? []).find((e: Any) => (e.slug === 'lodge-baleblood-draft' || e.system?.slug === 'lodge-baleblood-draft') && !e.isExpired);
    if (bale) {
      const newest = (receiver.itemTypes?.effect ?? []).find((e: Any) => e.name === effectApplied && Number(e.system?.duration?.value) > 0);
      if (newest) {
        const oldVal = Number(newest.system.duration.value);
        await newest.update({ 'system.duration.value': oldVal * 2 });
        rollNote = [rollNote, `Вязкая кровь: длительность удвоена (${oldVal} → ${oldVal * 2})`].filter(Boolean).join(' · ');
      }
      await bale.delete();
    }
  }
  if (chosen.activationId?.startsWith('rune-portable-')) {
    const wornNow = item.system?.equipped?.carryType === 'worn' && item.system?.equipped?.inSlot;
    if (wornNow) {
      await item.update({ 'system.equipped.inSlot': false, 'flags.lodge.folded': true });
      rollNote = 'Доспех свёрнут в переносную форму (КБ без доспеха)';
    } else if (item.flags?.lodge?.folded) {
      await item.update({ 'system.equipped.inSlot': true, 'system.equipped.carryType': 'worn', 'flags.lodge.-=folded': null });
      rollNote = 'Доспех развёрнут и снова надет';
    }
  }
  if (chosen.activationId?.startsWith('rune-conducting-')) {
    rollNote = [rollNote, 'Выберите стихию: +1d8 урона выбранной стихии до конца следующего хода (при крите — 1d8 продолжительного)'].filter(Boolean).join(' · ');
  }
  if (chosen.activationId?.startsWith('rune-bloodthirsty-')) {
    const targetLevel = Math.max(1, Number(receiver.level ?? 1) || 1);
    const gain = targetLevel * 2;
    const curTemp = Number(actor.system?.attributes?.hp?.temp ?? 0) || 0;
    if (gain > curTemp) await actor.update({ 'system.attributes.hp.temp': gain });
    rollNote = `Руна кровожадности: +${gain} временных ОЗ на 1 минуту (при уровне цели ${targetLevel})`;
  }
  if (chosen.activationId?.startsWith('rune-fanged-') && !item.system?.runes?.property?.includes('greaterFanged') && !item.system?.runes?.property?.includes('majorFanged')) {
    await actor.createEmbeddedDocuments('Item', [{
      type: 'effect', name: 'Клыкастая руна · звериный облик', img: item.img,
      system: { slug: 'lodge-fanged', duration: { unit: 'unlimited', value: -1, expiry: null, sustained: false }, rules: [] },
    }]);
    rollNote = 'Облик зверя: оружие зажато в пасти (снимается при выпускании)';
  }
  if (chosen.activationId?.startsWith('rune-deflecting-')) {
    await actor.createEmbeddedDocuments('Item', [{
      type: 'effect', name: 'Отклоняющая руна (сопротивление 5 физ. урону)', img: item.img,
      system: {
        slug: 'lodge-deflecting', duration: { unit: 'rounds', value: 1, expiry: 'turn-start', sustained: false },
        rules: [{ key: 'Resistance', type: 'physical', value: 5 }],
      },
    }]);
    rollNote = 'Сопротивление 5 физическому урону от критического удара при парировании';
  }
  if (chosen.activationId?.startsWith('rune-immovable-')) {
    await actor.increaseCondition('immobilized');
    rollNote = 'Доспех закреплён на месте (сдвиг: Атлетика КС 40)';
  }

  // Сначала накладываем эффект (пока сам предмет ещё находится на актёре для origin.item / ChoiceSet).
  let effectApplied: string | null = null;
  if(combatCard(item)?.delivery==='skin'){
    const previous=receiver.itemTypes.effect.filter((i:Any)=>i.slug?.startsWith('lodge-dose-toadskin-salve'));
    if(previous.length)await receiver.deleteEmbeddedDocuments('Item',previous.map((i:Any)=>i.id));
  }
  if (chosen.effectUuid) {
    const effectRank = chosen.spellRank ?? (Number(item.level ?? 1) || 1);
    effectApplied = await applyEffectFn(receiver, chosen.effectUuid, effectRank, actor, chosen.durationOverride, item);
  } else if (chosen.syntheticEffect) {
    if (applySyntheticEffectFn) {
      effectApplied = await applySyntheticEffectFn(receiver, chosen.syntheticEffect, actor, item);
    } else {
      const spec = chosen.syntheticEffect;
      const timed = spec.duration.unit !== 'unlimited' && spec.duration.unit !== 'encounter';
      const itemRollOptions = typeof item.getRollOptions === 'function' ? item.getRollOptions('origin:item') : [];
      await receiver.createEmbeddedDocuments('Item', [
        {
          type: 'effect',
          name: spec.name,
          img: spec.img ?? 'systems/pf2e/icons/default-icons/effect.svg',
          system: {
            slug: spec.slug,
            description: { value: spec.description },
            rules: spec.rules,
            level: { value: spec.level },
            duration: {
              value: timed ? Math.max(spec.duration.expiry === 'turn-end' && spec.duration.unit === 'rounds' ? 0 : 1, Math.trunc(spec.duration.value)) : -1,
              unit: spec.duration.unit,
              expiry: timed ? spec.duration.expiry ?? 'turn-start' : null,
              sustained: false,
            },
            tokenIcon: { show: true },
            context: { origin: { actor: actor.uuid, token: null, item: item.uuid ?? null, spellcasting: null, rollOptions: itemRollOptions }, target: { actor: receiver.uuid, token: null }, roll: null },
          },
        },
      ]);
      effectApplied = spec.name;
    }
  }

  if(item.slug?.startsWith('metabolism-booster-')){
    const meal=receiver.itemTypes.effect.find((e:Any)=>e.slug==='lodge-dose-meal');
    const mealAt=Number(G.game?.time?.worldTime??0)+600;
    if(meal)await meal.update({'flags.lodge.mealAt':mealAt});
    else await receiver.createEmbeddedDocuments('Item',[{
      type:'effect',name:'Ускоритель метаболизма · до еды',img:item.img,flags:{lodge:{mealAt}},
      system:{slug:'lodge-dose-meal',duration:{unit:'unlimited',value:-1,expiry:null,sustained:false},
        rules:['i3OJZU2nk64Df3xm','MIRkyAjyBeXivMa7','HL2l2VRSaQHu9lUw'].map(id=>({
          key:'GrantItem',uuid:'Compendium.pf2e.conditionitems.Item.'+id,inMemoryOnly:true
        }))}
    }]);
    rollNote='Недостатки до плотной еды (не менее 10 минут)';
  }
  // Само-состояния активации со спасброском (напр. «Заколка цветущих цветов» даёт Скрыт на 1 минуту).
  const selfApplied: string[] = [];
  if (chosen.save?.selfConditions?.length) {
    const names = await applyActivationConditions(actor, actor, item, chosen.save.selfConditions);
    selfApplied.push(...names);
  }

  // Затем списываем использование или удаляем расходуемый предмет.
  let consumed = false;
  if (beadKey && beadTable) {
    const savedBeads: Record<string, number> = { ...((item.flags?.lodge?.beadUses ?? {}) as Record<string, number>) };
    const cur = typeof savedBeads[beadKey] === 'number' ? savedBeads[beadKey]! : beadTable[beadKey]!;
    savedBeads[beadKey] = Math.max(0, cur - 1);
    for (const [k, maxVal] of Object.entries(beadTable)) {
      if (typeof savedBeads[k] !== 'number') savedBeads[k] = maxVal;
    }
    await item.update({ 'flags.lodge.beadUses': savedBeads });
  } else if (hasItemUses) {
    const max = Number(usesData.max) || 1;
    const current = Number(usesData.value ?? max) || 0;
    const next = current - 1;
    if (next <= 0 && usesData.autoDestroy && isConsumable) {
      if (qty > 1) {
        await item.update({ 'system.quantity': qty - 1, 'system.uses.value': max });
      } else {
        await item.delete();
        consumed = true;
      }
    } else {
      await item.update({ 'system.uses.value': next });
    }
  } else if (chosen.frequency) {
    const saved = { ...((item.flags?.lodge?.activations ?? {}) as Record<string, Json>) };
    const prev = (saved[freqKey] ?? {}) as { spent?: number };
    const spent = Number(prev.spent ?? 0) || 0;
    saved[freqKey] = { spent: spent + 1, max: chosen.frequency.max, per: chosen.frequency.per, spentAt: worldTime };
    await item.update({ 'flags.lodge.activations': saved });
  } else if (isConsumable) {
    if (qty === 1) {
      await item.delete();
      consumed = true;
    } else {
      await item.update({ 'system.quantity': qty - 1 });
    }
  }

  if(item.type==='effect' && chosen.activationId==='meal'){
    await item.delete();consumed=true;rollNote='Плотная еда · сняты только недостатки ускорителя метаболизма';
  }
  if(item.type==='effect' && chosen.activationId==='exhale'){
    const wait=1+Math.floor(Math.random()*4);
    await item.update({'flags.lodge.nextBreath':worldTime+6*wait});
    rollNote=[rollNote,'До повторного применения · '+wait+' р. (1d4)'].filter(Boolean).join(' · ');
  }
  if(item.type==='effect' && ['mucus','guard'].includes(chosen.activationId)){
    await item.delete();consumed=true;
    if(chosen.activationId==='guard')rollNote=chosen.name+' · учтите при применении урона';
  }
  const combinedNotes = [
    rollNote,
    !rollNote && !chosen.save && !chosen.spellUuid && !effectApplied?itemName+' · '+(chosen.name===itemName?'применено, разыграйте эффект по описанию':chosen.name):null,
    selfApplied.length ? `${actor.name}: ${selfApplied.join(', ')}` : null,
  ].filter((x): x is string => Boolean(x));

  const openSpellCard =
    chosen.spellUuid && !chosen.roll && !chosen.save && !effectApplied && !chosen.lightToggle
      ? { uuid: chosen.spellUuid, rank: chosen.spellRank }
      : null;

  return {
    itemName,
    activationName: chosen.name,
    effectApplied: effectApplied ?? (selfApplied.length ? selfApplied.join(', ') : null),
    spellUuid: chosen.spellUuid,
    spellRank: chosen.spellRank,
    consumed,
    ...(openSpellCard ? { openSpellCard } : {}),
    ...(rollResult !== undefined ? { rollResult } : {}),
    ...(combinedNotes.length ? { note: combinedNotes.join(' · ') } : {}),
  };
}

/** Восстанавливает частоты активаций предметов по часам кампании и при ночном отдыхе. */
export async function rechargeItemActivations(actor: Any, from: number, to: number, isRest = false): Promise<string[]> {
  const lines: string[] = [];
  const updates: Json[] = [];
  for (const item of actor?.inventory?.contents ?? []) {
    const saved = item.flags?.lodge?.activations as Record<string, { spent?: number; per?: string; spentAt?: number }> | undefined;
    if (!saved || typeof saved !== 'object') continue;
    let changed = false;
    const next: Record<string, unknown> = { ...saved };
    for (const [key, entry] of Object.entries(saved)) {
      if (!entry || !(Number(entry.spent) > 0)) continue;
      const per = String(entry.per ?? '');
      if (per === 'day') {
        if (isRest || (typeof entry.spentAt === 'number' && to - entry.spentAt >= 86400)) {
          delete next[key];
          changed = true;
          lines.push(`${actor.name}: снова можно — ${item.name}`);
        }
        continue;
      }
      const sec = frequencySeconds(per);
      if (!sec) continue;
      const since = typeof entry.spentAt === 'number' ? entry.spentAt : from;
      if (to - since >= sec) {
        delete next[key];
        changed = true;
        lines.push(`${actor.name}: снова можно — ${item.name}`);
      }
    }
    if (changed) {
      updates.push({
        _id: item.id,
        ...(Object.keys(next).length ? { 'flags.lodge.activations': next } : { 'flags.lodge.-=activations': null }),
      });
    }
  }
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
  return lines;
}
