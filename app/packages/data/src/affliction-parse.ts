/**
 * Разбор описаний ядов, болезней и проклятий PF2e (EN + RU) в структурированные стадии недуга.
 * Без зависимостей от движка PF2e: работает и в @lodge/core, и в окне Ложи для предзаполнения диалога.
 */
import { withRank } from './spell-text.ts';

export type AfflictionKind = 'poison' | 'disease' | 'curse' | 'drug';
export type AfflictionSave = 'fortitude' | 'reflex' | 'will';

export interface AfflictionCondition {
  slug: string;
  value?: number;
}

export interface AfflictionSpeedPenalty {
  /** Отрицательное значение штрафа в футах (например -5, -10). */
  value: number;
  type: 'status' | 'circumstance' | 'untyped';
}

export interface ParsedAfflictionStage {
  stage: number;
  durationSeconds: number | null;
  durationText: string;
  conditions: AfflictionCondition[];
  damage: string | null;
  speedPenalty?: AfflictionSpeedPenalty | null;
  /** Связанные эффекты снаряжения (@UUID[...equipment-effects...]), относящиеся именно к этой стадии. */
  effectUuids?: string[];
  text: string;
}

export interface ParsedAffliction {
  name: string;
  kind: AfflictionKind;
  save: AfflictionSave;
  dc: number | null;
  virulent: boolean;
  onsetSeconds: number | null;
  onsetText: string;
  maxDurationSeconds: number | null;
  maxDurationText: string;
  stages: ParsedAfflictionStage[];
  sourceUuid: string | null;
}

export interface ParseAfflictionOptions {
  resolveUuid?: (uuid: string) => string | null;
  defaultSave?: AfflictionSave | null;
  defaultDc?: number | null;
  rank?: number | null;
}

const CONDITION_BY_UUID: Record<string, { slug: string; label: string }> = {
  XgEqL1kFApUbl5Z2: { slug: 'blinded', label: 'Слепота' },
  '6dNUvdb1dhToNDj3': { slug: 'broken', label: 'Сломан' },
  i3OJZU2nk64Df3xm: { slug: 'clumsy', label: 'Неуклюжесть' },
  DmAIPqOBomZ7H95W: { slug: 'concealed', label: 'Скрыт' },
  yblD8fOR1J8rDwEQ: { slug: 'confused', label: 'Замешательство' },
  '9qGBRpbX9NEwtAAr': { slug: 'controlled', label: 'Под контролем' },
  zXZjC8HLaRoLR17U: { slug: 'cursebound', label: 'Проклятый' },
  TkIyaNPgTZFBCCuh: { slug: 'dazzled', label: 'Ослеплён' },
  '9PR9y0bi4JPKnHPR': { slug: 'deafened', label: 'Глухота' },
  '3uh1r86TzbQvosxv': { slug: 'doomed', label: 'Обречён' },
  '4D2KBtexWXa6oUMR': { slug: 'drained', label: 'Истощён' },
  yZRUzMqrMmfLu0V1: { slug: 'dying', label: 'При смерти' },
  D5mg6Tc7Jzrj6ro7: { slug: 'encumbered', label: 'Перегружен' },
  MIRkyAjyBeXivMa7: { slug: 'enfeebled', label: 'Ослаблен' },
  AdPVz7rbaVSRxHFg: { slug: 'fascinated', label: 'Заворожён' },
  HL2l2VRSaQHu9lUw: { slug: 'fatigued', label: 'Утомление' },
  sDPxOjQ9kx2RZE8D: { slug: 'fleeing', label: 'Бегство' },
  v66R7FdOf11l94im: { slug: 'friendly', label: 'Дружественный' },
  TBSHQspnbcqxsmjL: { slug: 'frightened', label: 'Напуган' },
  kWc1fhmv9LBiTuei: { slug: 'grabbed', label: 'Схвачен' },
  v44P3WUcU1j0115l: { slug: 'helpful', label: 'Любезный' },
  iU0fEDdBp3rXpTMC: { slug: 'hidden', label: 'Спрятан' },
  ud7gTLwPeklzYSXG: { slug: 'hostile', label: 'Враждебный' },
  eIcWbB5o3pP6OIMe: { slug: 'immobilized', label: 'Обездвижен' },
  fuG8dgthlDWfWjIA: { slug: 'indifferent', label: 'Безразличный' },
  zJxUflt9np0q4yML: { slug: 'invisible', label: 'Невидимый' },
  '1wQY3JYyhMYeeV2G': { slug: 'observed', label: 'Замечен' },
  AJh5ex99aV6VTggg: { slug: 'off-guard', label: 'Застигнут врасплох' },
  '6uEgoh53GbXuHpTF': { slug: 'paralyzed', label: 'Парализован' },
  lDVqvLKA6eF3Df60: { slug: 'persistent-damage', label: 'Продолжительный урон' },
  dTwPJuKgBQCMxixg: { slug: 'petrified', label: 'Окаменение' },
  j91X7x0XSomq8d60: { slug: 'prone', label: 'Ничком' },
  nlCjDvLMf2EkV2dl: { slug: 'quickened', label: 'Ускорен' },
  VcDeM8A5oI6VqhbM: { slug: 'restrained', label: 'Сдерживаем' },
  fesd1n5eVhpCSS18: { slug: 'sickened', label: 'Тошнота' },
  xYTAsEpcJE1Ccni3: { slug: 'slowed', label: 'Замедлен' },
  dfCMdR4wnpbYNTix: { slug: 'stunned', label: 'Ошеломлён' },
  e1XGnhKNSQIm5IXg: { slug: 'stupefied', label: 'Одурманен' },
  fBnFDH2MTzgFijKf: { slug: 'unconscious', label: 'Без сознания' },
  VRSef5y1LmL2Hkjf: { slug: 'undetected', label: 'Необнаружен' },
  I1ffBVISxLr2gC4u: { slug: 'unfriendly', label: 'Недружественный' },
  '9evPzg9E6muFcoSk': { slug: 'unnoticed', label: 'Незамечен' },
  Yl48xTdMh3aeQYL2: { slug: 'wounded', label: 'Ранен' },
};

const CONDITION_LABEL_BY_SLUG = new Map<string, string>(
  Object.values(CONDITION_BY_UUID).map((entry) => [entry.slug, entry.label]),
);

const WB = '(?<![A-Za-zА-Яа-яЁё])';
const WE = '(?![A-Za-zА-Яа-яЁё])';

const CONDITION_PATTERNS: { slug: string; valued: boolean; re: RegExp }[] = [
  { slug: 'sickened', valued: true, re: new RegExp(`${WB}(?:sickened|тошнот[аыуе]?)\\s*(\\d+)?`, 'i') },
  { slug: 'enfeebled', valued: true, re: new RegExp(`${WB}(?:enfeebled|ослаблен(?:ие|ный|а|ы|о)?|слабость)\\s*(\\d+)?`, 'i') },
  { slug: 'clumsy', valued: true, re: new RegExp(`${WB}(?:clumsy|неуклюж(?:ий|есть|ость|и|а|о)?)\\s*(\\d+)?`, 'i') },
  { slug: 'drained', valued: true, re: new RegExp(`${WB}(?:drained|истощ[её]н(?:ие|ный|ная|ное|а|ы|о)?|истонч[её]н(?:ие|ный|а|ы)?|осуш[её]н)\\s*(\\d+)?`, 'i') },
  { slug: 'stupefied', valued: true, re: new RegExp(`${WB}(?:stupefied|одурманен(?:ие|ный|а|ы|о)?)\\s*(\\d+)?`, 'i') },
  { slug: 'frightened', valued: true, re: new RegExp(`${WB}(?:frightened|напуган(?:ный|а|ы|о)?|испуг(?:ан)?)\\s*(\\d+)?`, 'i') },
  { slug: 'slowed', valued: true, re: new RegExp(`${WB}(?:slowed|замедлен(?:ие|ный|а|ы|о)?)\\s*(\\d+)?`, 'i') },
  { slug: 'doomed', valued: true, re: new RegExp(`${WB}(?:doomed|обреч[её]н(?:ие|ный|а|ы|о)?)\\s*(\\d+)?`, 'i') },
  { slug: 'stunned', valued: true, re: new RegExp(`${WB}(?:stunned|ошеломл[её]н(?:ие|ный|а|ы|о)?)\\s*(\\d+)?`, 'i') },
  { slug: 'fatigued', valued: false, re: new RegExp(`${WB}(?:fatigued|утомл[её]н(?:ие|ный|а|ы|о)?|утомление|устал)${WE}`, 'i') },
  { slug: 'paralyzed', valued: false, re: new RegExp(`${WB}(?:paralyzed|паралич(?:ем|ом)?|парализован(?:а|ы|о)?)${WE}`, 'i') },
  { slug: 'unconscious', valued: false, re: new RegExp(`${WB}(?:unconscious|без сознания|теряет сознание|потерял[аои]? сознание)${WE}`, 'i') },
  { slug: 'confused', valued: false, re: new RegExp(`${WB}(?:confused|растерян(?:а|ы|о)?|сбит с толку|замешательств[еаоу]?)${WE}`, 'i') },
  { slug: 'blinded', valued: false, re: new RegExp(`${WB}(?:blinded|ослепл[её]н(?:а|ы|о)?|слепот[аыуе]?)${WE}`, 'i') },
  { slug: 'deafened', valued: false, re: new RegExp(`${WB}(?:deafened|оглох(?:ла|ли|ло)?|глухот[аыуе]?)${WE}`, 'i') },
  { slug: 'dazzled', valued: false, re: new RegExp(`${WB}(?:dazzled|рассеян(?:а|ы|о)?|ослепл[её]н(?:а|ы|о)? светом)${WE}`, 'i') },
  { slug: 'fascinated', valued: false, re: new RegExp(`${WB}(?:fascinated|заворож[её]н(?:ный|а|ы|о)?)${WE}`, 'i') },
  { slug: 'petrified', valued: false, re: new RegExp(`${WB}(?:petrified|окамен(?:ение|ел[аои]?|елый))${WE}`, 'i') },
  { slug: 'off-guard', valued: false, re: new RegExp(`${WB}(?:off-guard|flat-footed|застигнут(?:а|ы|о)?\\s+врасплох)${WE}`, 'i') },
  { slug: 'immobilized', valued: false, re: new RegExp(`${WB}(?:immobilized|обездвижен(?:ный|а|ы|о)?)${WE}`, 'i') },
  { slug: 'encumbered', valued: false, re: new RegExp(`${WB}(?:encumbered|перегружен(?:ный|а|ы|о)?)${WE}`, 'i') },
  { slug: 'prone', valued: false, re: new RegExp(`${WB}(?:prone|ничком)${WE}`, 'i') },
];

const TRAIT_RU: Record<string, string> = {
  disease: 'болезнь',
  poison: 'яд',
  curse: 'проклятие',
  virulent: 'заразный',
  fear: 'страх',
  emotion: 'эмоция',
  mental: 'ментальный',
  manipulate: 'воздействие',
  concentrate: 'концентрация',
  humanoid: 'гуманоид',
  goblin: 'гоблин',
  void: 'пустота',
  death: 'смерть',
  alchemical: 'алхимический',
  potion: 'зелье',
  magical: 'магический',
  incapacitation: 'недееспособность',
  olfactory: 'обонятельный',
  auditory: 'слуховой',
  visual: 'зрительный',
};

const DAMAGE_RU: Record<string, string> = {
  poison: 'урона ядом',
  mental: 'ментального урона',
  void: 'урона пустотой',
  negative: 'негативного урона',
  spirit: 'духовного урона',
  acid: 'урона кислотой',
  fire: 'урона огнём',
  cold: 'урона холодом',
  electricity: 'урона электричеством',
  sonic: 'урона звуком',
  bleed: 'кровотечения',
  piercing: 'колющего урона',
  slashing: 'рубящего урона',
  bludgeoning: 'дробящего урона',
  vitality: 'урона жизненной силой',
  positive: 'позитивного урона',
  force: 'силового урона',
  evil: 'урона злом',
  good: 'урона добром',
  chaotic: 'урона хаосом',
  lawful: 'урона законом',
};

const AFF_DMG_TYPE_RU: Record<string, string> = {
  poison: 'урона ядом',
  acid: 'урона кислотой',
  fire: 'урона огнём',
  cold: 'урона холодом',
  electricity: 'урона электричеством',
  sonic: 'урона звуком',
  mental: 'ментального урона',
  void: 'урона пустотой',
  negative: 'негативного урона',
  vitality: 'урона жизненной силой',
  positive: 'позитивного урона',
  bleed: 'урона кровотечением',
  piercing: 'колющего урона',
  slashing: 'рубящего урона',
  bludgeoning: 'дробящего урона',
  force: 'силового урона',
  spirit: 'урона духом',
  precision: 'точного урона',
  untyped: 'урона',
};

const EN_STAGE_TERMS: Array<[RegExp, string]> = [
  [/\bcarrier with no ill effects?\b/gi, 'переносчик без эффектов заболевания'],
  [/\bas stage (\d+)\b/gi, 'как стадия $1'],
  [/\benfeebled\b/gi, 'ослабление'],
  [/\bclumsy\b/gi, 'неуклюжесть'],
  [/\bstupefied\b/gi, 'одурманивание'],
  [/\bdrained\b/gi, 'истощение'],
  [/\bsickened\b/gi, 'тошнота'],
  [/\bslowed\b/gi, 'замедление'],
  [/\bdoomed\b/gi, 'обречённость'],
  [/\bfrightened\b/gi, 'испуг'],
  [/\bstunned\b/gi, 'ошеломление'],
  [/\bfatigued\b/gi, 'утомление'],
  [/\bparalyzed\b/gi, 'паралич'],
  [/\bunconscious\b/gi, 'без сознания'],
  [/\bconfused\b/gi, 'замешательство'],
  [/\bblinded\b/gi, 'слепота'],
  [/\bdazzled\b/gi, 'ослепление'],
  [/\bdeafened\b/gi, 'глухота'],
  [/\bpetrified\b/gi, 'окаменение'],
  [/\boff-guard\b/gi, 'застигнут врасплох'],
  [/\bflat-footed\b/gi, 'застигнут врасплох'],
  [/\bimmobilized\b/gi, 'обездвиженность'],
  [/\bgrabbed\b/gi, 'захват'],
  [/\brestrained\b/gi, 'сдерживание'],
  [/\bfascinated\b/gi, 'очарование'],
  [/\bfleeing\b/gi, 'бегство'],
  [/\bprone\b/gi, 'ничком'],
  [/\bbroken\b/gi, 'сломано'],
  [/\b(?:death|dead)\b/gi, 'смерть'],
  [/\band\b/gi, 'и'],
];

function localizeStageText(text: string): string {
  let out = text;
  for (const [re, ru] of EN_STAGE_TERMS) {
    out = out.replace(re, ru);
  }
  return out.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();
}

const SAVE_RU: Record<string, string> = {
  fortitude: 'Стойкость',
  reflex: 'Рефлекс',
  will: 'Воля',
  flat: 'Чистая проверка',
};

const SHAPE_RU: Record<string, string> = {
  burst: 'взрыв',
  cone: 'конус',
  line: 'линия',
  emanation: 'эманация',
};

export function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export interface DurationDice {
  dice: string;
  count: number;
  faces: number;
  unitSeconds: number;
  unitLabel: string;
}

function extractStageEffectUuids(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/@UUID\[(Compendium\.[\w-]+\.equipment-effects\.Item\.[^\]]+)\]/gi)) {
    const uuid = m[1]!;
    if (!out.includes(uuid)) out.push(uuid);
  }
  return out;
}

const DURATION_UNIT_RE =
  /(\d+(?:\s*d\s*\d+)?)\s*(rounds?|рнд\.?|рд\.?|раунд(?:а|ов|\.)?|minutes?|min\.?|минут[аыу]?|мин\.?|hours?|hrs?\.?|час(?:а|ов)?|ч\.?|days?|дн\.?|д(?:ень|ня|ней|ля)|сут(?:ки|ок)?|weeks?|wks?\.?|нед\.?|недел[яиьеюй]|months?|мес\.?|месяц(?:а|ев)?)/i;

function durationUnitInfo(rawUnit: string): { unitSeconds: number; unitLabel: string } {
  const unit = rawUnit.toLowerCase();
  if (/^(?:round|рнд|рд|раунд)/.test(unit)) return { unitSeconds: 6, unitLabel: 'раунд.' };
  if (/^(?:min|мин)/.test(unit)) return { unitSeconds: 60, unitLabel: 'мин.' };
  if (/^(?:h|ч)/.test(unit)) return { unitSeconds: 3600, unitLabel: 'ч.' };
  if (/^(?:w|нед)/.test(unit)) return { unitSeconds: 7 * 86400, unitLabel: 'нед.' };
  if (/^(?:mo|мес)/.test(unit)) return { unitSeconds: 28 * 86400, unitLabel: 'мес.' };
  return { unitSeconds: 86400, unitLabel: 'дн.' };
}

export function parseDurationDice(text: string): DurationDice | null {
  const m = DURATION_UNIT_RE.exec(text);
  if (!m) return null;
  const rawQty = m[1]!.replace(/\s+/g, '');
  const diceMatch = /^(\d+)d(\d+)$/i.exec(rawQty);
  if (!diceMatch) return null;
  const count = Math.max(1, Number(diceMatch[1]));
  const faces = Math.max(2, Number(diceMatch[2]));
  const { unitSeconds, unitLabel } = durationUnitInfo(m[2]!);
  return { dice: `${count}d${faces}`, count, faces, unitSeconds, unitLabel };
}

export function parseDurationSeconds(text: string): { seconds: number | null; label: string } {
  const m = DURATION_UNIT_RE.exec(text);
  if (!m) return { seconds: null, label: text.trim() };
  const rawQty = m[1]!.replace(/\s+/g, '');
  const diceMatch = /^(\d+)d(\d+)$/i.exec(rawQty);
  const n = Math.max(1, Number(diceMatch ? diceMatch[1] : rawQty));
  const qtyText = diceMatch ? `${Number(diceMatch[1])}d${Number(diceMatch[2])}` : String(n);
  const { unitSeconds, unitLabel } = durationUnitInfo(m[2]!);
  return { seconds: n * unitSeconds, label: `${qtyText} ${unitLabel}` };
}

function splitDamageParts(raw: string): string[] {
  const noOpts = raw.split('|')[0]!.trim();
  const unwrapped = noOpts.startsWith('(') && noOpts.endsWith(')') ? noOpts.slice(1, -1).trim() : noOpts;
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (const ch of unwrapped) {
    if (ch === '[') depth++;
    else if (ch === ']' && depth > 0) depth--;
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.length ? parts : [noOpts];
}

function formatDamagePart(part: string, russian: boolean): string {
  const bracketed: string[] = [];
  const expr = part
    .replace(/\[([^\]]*)\]/g, (_, inside: string) => {
      for (const token of inside.split(',')) {
        const clean = token.trim().toLowerCase();
        if (clean) bracketed.push(clean);
      }
      return '';
    })
    .replace(/^\((\d+)\)(d\d+)/i, '$1$2')
    .replace(/^\(([^()]+)\)$/, '$1')
    .trim();

  if (!bracketed.length) return expr;
  if (!russian) return `${expr} ${bracketed.join(' ')}`.trim();

  const persistent = bracketed.includes('persistent');
  const types = bracketed.filter((t) => t !== 'persistent' && t !== 'splash' && t !== 'precision');
  const mainType = types[0] ?? '';
  const typeLabel = DAMAGE_RU[mainType] ?? types.join(' ');
  if (persistent) {
    const cleanType = typeLabel.replace(/^урона\s+/, '');
    return `${expr} продолжительного ${cleanType ? `урона (${cleanType})` : 'урона'}`.trim();
  }
  return typeLabel ? `${expr} ${typeLabel}`.trim() : expr;
}

function cleanInlineTokens(raw: string, resolveUuid?: (uuid: string) => string | null): string {
  const resolve = (uuid: string): string => {
    const cond = /Compendium\.pf2e\.conditionitems\.Item\.([A-Za-z0-9]+)/i.exec(uuid);
    if (cond && CONDITION_BY_UUID[cond[1]!]) return CONDITION_BY_UUID[cond[1]!]!.label;
    const resolved = resolveUuid?.(uuid) ?? (globalThis as { fromUuidSync?: (u: string) => { name?: string } | null }).fromUuidSync?.(uuid)?.name;
    if (resolved) return String(resolved);
    const tail = uuid.split('.').pop() ?? '';
    return tail && !/^[A-Za-z0-9]{16}$/.test(tail) ? tail : 'соответствующий эффект';
  };

  return raw
    .replace(/\[\[\/act\s+([^\]\s]+)(?:[^\]]*)\]\](?:\{([^}]+)\})?/gi, (_, slug: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      const s = slug.trim().toLowerCase();
      if (s === 'track') return 'выслеживание';
      if (s === 'gather-information') return 'сбор сведений';
      return s.replace(/-/g, ' ');
    })
    .replace(/\[\[\/(?:r|br|gmr|gmroll|roll)\s+((?:[^\[\]]|\[[^\[\]]*\])+)\]\](?:\{([^}]+)\})?/gi, (_, expr: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      return expr
        .split('#')[0]!
        .replace(/\[([^\]]+)\]/g, (_, t: string) => {
          const ru = AFF_DMG_TYPE_RU[t.trim().toLowerCase()];
          return ru ? ` ${ru}` : ` ${t.trim()}`;
        })
        .replace(/\s+/g, ' ')
        .trim();
    })
    .replace(/@UUID\[([^\]]+)\]\{([^}]+)\}/g, (_, u: string, lbl: string) => {
      const trimmed = lbl.trim();
      if (!/[А-Яа-яЁё]/.test(trimmed)) {
        const resolved = resolve(u);
        if (resolved && resolved !== u && /[А-Яа-яЁё]/.test(resolved)) {
          const val = /\b(\d+)\s*$/.exec(trimmed)?.[1];
          return val && !/\d+$/.test(resolved) ? `${resolved} ${val}` : resolved;
        }
      }
      return trimmed;
    })
    .replace(/@UUID\[([^\]]+)\]/g, (_, u: string) => resolve(u))
    .replace(/@Condition\[([^|\]]+)(?:\|([^\]]*))?\](?:\{([^}]+)\})?/gi, (_, slug: string, opts?: string, lbl?: string) => {
      if (lbl && /[А-Яа-яЁё]/.test(lbl)) return lbl.trim();
      const base = CONDITION_LABEL_BY_SLUG.get(slug.trim().toLowerCase());
      if (!base) return (lbl ?? slug).trim();
      const val = (opts ? /\d+/.exec(opts)?.[0] : null) ?? (lbl ? /\d+/.exec(lbl)?.[0] : null);
      return val ? `${base} ${val}` : base;
    })
    .replace(/@Damage\[((?:[^\[\]]|\[[^\[\]]*\])+)\](?:\{([^}]+)\})?/gi, (_, inner: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      return splitDamageParts(inner)
        .map((p) => formatDamagePart(p, true))
        .filter(Boolean)
        .join(' и ');
    })
    .replace(/@Check\[([^|\]]+)(?:\|([^\]]*))?\](?:\{([^}]+)\})?/gi, (_, type: string, opts?: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      const name = SAVE_RU[type.trim().toLowerCase()] ?? type.trim();
      const dc = opts ? /dc:(\d+)/i.exec(opts)?.[1] : null;
      return dc ? `${name} КС ${dc}` : name;
    })
    .replace(/@Trait\[([^|\]]+)(?:\|[^\]]*)?\](?:\{([^}]+)\})?/gi, (_, slug: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      return TRAIT_RU[slug.trim().toLowerCase()] ?? slug.trim();
    })
    .replace(/@Template\[([^|\]]+)(?:\|([^\]]*))?\](?:\{([^}]+)\})?/gi, (_, shape: string, opts?: string, lbl?: string) => {
      if (lbl) return lbl.trim();
      const dist = opts ? /distance:(\d+)/i.exec(opts)?.[1] : null;
      const shapeName = SHAPE_RU[shape.trim().toLowerCase()] ?? shape.trim();
      return dist ? `${shapeName} ${dist} фт` : shapeName;
    })
    .replace(/@Counteract\[([^\]]+)\](?:\{([^}]+)\})?/gi, (_, inner: string, lbl?: string) => lbl?.trim() || inner.split('|')[0]!.trim())
    .replace(/@Unit\[([^\]]+)\](?:\{([^}]+)\})?/gi, (_, inner: string, lbl?: string) => lbl?.trim() || inner.split('|')[0]!.trim())
    .replace(/@Glyph\[[^\]]+\]/gi, '')
    .replace(/@Localize\[[^\]]+\]/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\b(?:damage|урона)\s+(?:damage|урона)\b/gi, 'урона')
    .replace(/(\d+d\d+(?:\s*[+-]\s*\d+)?\s+[а-яё\s()]+?)\s+damage(?![a-z])/gi, '$1')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

function extractConditions(rawHtml: string, resolveUuid?: (uuid: string) => string | null): AfflictionCondition[] {
  const found = new Map<string, number | undefined>();
  // Сначала @Condition[slug|...] и @UUID[...conditionitems.Item.id]{Label}
  for (const m of rawHtml.matchAll(/@Condition\[([^|\]]+)(?:\|([^\]]*))?\](?:\{([^}]*)\})?/gi)) {
    const slug = m[1]!.trim().toLowerCase();
    const valMatch = /\d+/.exec(m[3] ?? m[2] ?? '');
    found.set(slug, valMatch ? Number(valMatch[0]) : undefined);
  }
  for (const m of rawHtml.matchAll(/@UUID\[Compendium\.pf2e\.conditionitems\.Item\.([A-Za-z0-9]+)\](?:\{([^}]*)\})?/gi)) {
    const entry = CONDITION_BY_UUID[m[1]!];
    if (entry) {
      const valMatch = /\d+/.exec(m[2] ?? '');
      if (!found.has(entry.slug) || valMatch) found.set(entry.slug, valMatch ? Number(valMatch[0]) : found.get(entry.slug));
    }
  }
  const plain = cleanInlineTokens(rawHtml, resolveUuid);
  for (const entry of CONDITION_PATTERNS) {
    const m = entry.re.exec(plain);
    if (!m) continue;
    // Не захватываем состояние, если оно упомянуто в оговорке «не может снизить / иммунитет к ...»
    const before = plain.slice(Math.max(0, m.index - 45), m.index).toLowerCase();
    if (/(?:иммун|не может снизить|не улучша|can't reduce|cannot reduce|immune to)/.test(before) && !found.has(entry.slug)) {
      continue;
    }
    if (!found.has(entry.slug)) {
      found.set(entry.slug, entry.valued ? Math.max(1, Number(m[1]) || 1) : undefined);
    }
  }
  return [...found.entries()].map(([slug, value]) => (value !== undefined ? { slug, value } : { slug }));
}

function extractDamage(rawHtml: string): string | null {
  const dmg = /@Damage\[((?:[^\[\]]|\[[^\[\]]*\])+)\]/i.exec(rawHtml);
  if (dmg) {
    return splitDamageParts(dmg[1]!)
      .map((p) => formatDamagePart(p, false))
      .filter(Boolean)
      .join(' + ');
  }
  const dice = /(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*(?:poison|mental|negative|void|spirit|acid|fire|cold|electricity|bleed|piercing|slashing|bludgeoning|яд(?:ом|а)?|псих|кислот|огн|холод|электр|кровотеч)/i.exec(
    cleanInlineTokens(rawHtml),
  );
  return dice ? dice[0].trim() : null;
}

function detectSpeedPenaltyType(context: string): 'status' | 'circumstance' | 'untyped' {
  if (/(?:circumstance|обстоятельств)/i.test(context)) return 'circumstance';
  if (/(?:untyped|без\s+типа)/i.test(context)) return 'untyped';
  return 'status';
}

export function extractSpeedPenalty(rawHtml: string, cleanText = ''): AfflictionSpeedPenalty | null {
  const text = (cleanText || stripHtml(rawHtml)).replace(/\s+/g, ' ').trim();
  if (!text || !/(?:speed|скорост)/i.test(text)) return null;

  const patterns: RegExp[] = [
    // EN/RU: штраф [состояния|обстоятельства] −5 футов к/ко [всем] [своим] Скоростям | status penalty of -10 feet to all Speeds
    /(?:штраф[А-Яа-яЁё]*\s+(?:(?:состояни[А-Яа-яЁё]*|статусн[А-Яа-яЁё]*|обстоятельственн[А-Яа-яЁё]*)\s+)?|(?:\b(?:status|circumstance)\b\s+)?penalty\s+(?:of\s+)?)[-–—−]?\s*(\d+)\s*(?:футов|фута|фут\.?|фт\.?|feet|foot|ft\.?)?\s*(?:к(?:о)?\s+(?:все[мх]?\s+)?(?:сво[иеймх]+\s+)?скорост[А-Яа-яЁё]*|to\s+(?:all\s+(?:of\s+your\s+|its\s+)?|your\s+|its\s+)?Speeds?)/gi,
    // EN: -10-foot status penalty to all Speeds | –5-foot penalty to Speed | –10 status penalty to Speed
    /[-–—−]?\s*(\d+)\s*(?:-\s*(?:foot|ft\.?)|feet|foot|ft\.?)?\s+(?:(?:status|circumstance)\s+)?penalty\s+to\s+(?:all\s+(?:of\s+your\s+|its\s+)?|your\s+|its\s+)?Speeds?/gi,
    // EN: speed penalty of -10 feet
    /(?:(?:status|circumstance)\s+)?speed\s+penalty\s+of\s+[-–—−]?\s*(\d+)\s*(?:feet|foot|ft\.?)/gi,
    // RU: штраф [состояния] к скорости -10 фт
    /(?:(?:состояни[А-Яа-яЁё]*|статусн[А-Яа-яЁё]*|обстоятельственн[А-Яа-яЁё]*)\s+)?штраф[А-Яа-яЁё]*\s+к(?:о)?\s+(?:все[мх]?\s+)?(?:сво[иеймх]+\s+)?скорост[А-Яа-яЁё]*\s+[-–—−]?\s*(\d+)\s*(?:футов|фута|фут\.?|фт\.?)/gi,
    // RU/EN: все скорости снижены на 10 футов / Скорость существа снижается на 10 футов / Speeds reduced by 10 feet
    /(?:все\s+)?скорост[иьяь]+\s+(?:существа\s+)?(?:сниж[А-Яа-яЁё]*|уменьш[А-Яа-яЁё]*)\s+на\s+(\d+)\s*(?:футов|фута|фут\.?|фт\.?)/gi,
    /(?:Speeds?\s+(?:are|is)\s+reduced\s+by|reduce(?:s|d)?\s+(?:all\s+(?:of\s+your\s+|its\s+)?|your\s+|its\s+)?Speeds?\s+by)\s+(\d+)\s*(?:feet|foot|ft\.?)/gi,
    // Shorthand: −5 футов к Скорости / -5 ft to Speed
    /[-–—−]\s*(\d+)\s*(?:футов|фута|фут\.?|фт\.?|feet|foot|ft\.?)\s+(?:к(?:о)?\s+)?(?:все[мх]?\s+)?(?:сво[иеймх]+\s+)?(?:скорост[А-Яа-яЁё]*|Speeds?)/gi,
  ];

  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const idx = m.index ?? 0;
      const before = text.slice(Math.max(0, idx - 35), idx);
      // Исключаем бонусы (+10 футов, status bonus)
      if (/(?:бонус|bonus)\s*$/i.test(before) || /\+\s*$/.test(before) || /\b(?:бонус|bonus)\b/i.test(m[0])) continue;
      // Для паттернов без слова «штраф/penalty» требуем, чтобы совпадение не начиналось с '+'
      const n = Number(m[1]);
      if (!Number.isFinite(n) || n <= 0 || n > 100) continue;
      const around = text.slice(Math.max(0, idx - 30), Math.min(text.length, idx + m[0].length + 25));
      return { value: -Math.trunc(n), type: detectSpeedPenaltyType(around) };
    }
  }
  return null;
}

export function looksLikeAffliction(texts: string[], traits: string[]): boolean {
  const traitSet = new Set(traits.map((t) => t.toLowerCase()));
  const hasAffTrait =
    traitSet.has('disease') ||
    traitSet.has('poison') ||
    traitSet.has('curse') ||
    traitSet.has('болезнь') ||
    traitSet.has('яд') ||
    traitSet.has('проклятие');
  if (traitSet.has('healing') || traitSet.has('исцеление')) return false;
  const joined = texts.join('\n');
  const hasStages = new RegExp(`${WB}(?:stage|стадия)\\s*1${WE}`, 'i').test(joined);
  return (
    hasStages ||
    (hasAffTrait &&
      new RegExp(`${WB}(?:saving throw|спасбросок|защита|fortitude|стойкость|will|воля|reflex|реакци|рефлекс)`, 'i').test(joined))
  );
}

export function parseAfflictionFromHtml(
  name: string,
  kindHint: string | null,
  htmlParts: string[],
  traits: string[] = [],
  uuid: string | null = null,
  options: ParseAfflictionOptions = {},
): ParsedAffliction | null {
  const rawHtml = htmlParts.filter(Boolean).join('\n');
  if (!rawHtml.trim()) return null;

  const effectiveRank = typeof options.rank === 'number' && options.rank > 0 ? options.rank : 1;
  const html = rawHtml.includes('@item.') ? withRank(rawHtml, effectiveRank, effectiveRank) : rawHtml;

  const traitSet = new Set(traits.map((t) => t.toLowerCase()));
  const hintAndName = `${kindHint ?? ''} ${name}`;
  let kind: AfflictionKind = 'disease';
  if (traitSet.has('poison') || traitSet.has('яд') || new RegExp(`${WB}(?:poison|яд[ауеом]?)${WE}`, 'i').test(hintAndName)) kind = 'poison';
  else if (
    traitSet.has('curse') ||
    traitSet.has('проклятие') ||
    new RegExp(`${WB}(?:curse|проклят(?:ие|ия|ию|ием|ье)?)`, 'i').test(hintAndName)
  ) {
    kind = 'curse';
  } else if (
    traitSet.has('disease') ||
    traitSet.has('болезнь') ||
    new RegExp(`${WB}(?:disease|болезн[ьиью]?)`, 'i').test(hintAndName)
  ) {
    kind = 'disease';
  } else if (new RegExp(`${WB}(?:проклят(?:ию|ием|ьем|ие)|curse)${WE}`, 'i').test(html)) {
    kind = 'curse';
  }

  const virulent =
    traitSet.has('virulent') ||
    traitSet.has('заразный') ||
    new RegExp(`${WB}(?:virulent|вирулентн\\w*|заразн\\w*)`, 'i').test(html);

  // Saving throw & DC
  let save: AfflictionSave = options.defaultSave ?? (kind === 'curse' ? 'will' : 'fortitude');
  let dc: number | null = null;
  // Сначала ищем явный заголовок «Saving Throw / Спасбросок / Испытание», чтобы не схватить КС зависимости у препаратов.
  const saveHeaderMatch = /<strong>\s*(?:Saving\s+Throw|Спасбросок|Испытание)\s*:?\s*<\/strong>([^<]*(?:<(?!(?:\/p|\/li|p|li|strong)\b)[^>]*>[^<]*)*)/i.exec(html);
  const saveHeaderChunk = saveHeaderMatch?.[1] ?? '';
  const headerCheckInline = saveHeaderChunk
    ? /@Check\[(?:[^\]]*?(?:type:)?(fortitude|reflex|will)[^\]]*?dc:(\d+)|[^\]]*?dc:(\d+)[^\]]*?(?:type:)?(fortitude|reflex|will))/i.exec(saveHeaderChunk)
    : null;
  const headerDcMatch = saveHeaderChunk ? /(?:DC|КС|СЛ)\s*(\d+)/i.exec(saveHeaderChunk) : null;
  if (headerCheckInline) {
    save = (headerCheckInline[1] ?? headerCheckInline[4])!.toLowerCase() as AfflictionSave;
    dc = Number(headerCheckInline[2] ?? headerCheckInline[3]);
  } else if (headerDcMatch) {
    dc = Number(headerDcMatch[1]);
    if (new RegExp(`${WB}(?:reflex|реакци[яиюей]?|рефлекс[ауом]?)`, 'i').test(saveHeaderChunk)) save = 'reflex';
    else if (new RegExp(`${WB}(?:will|вол[яеию])`, 'i').test(saveHeaderChunk)) save = 'will';
    else if (new RegExp(`${WB}(?:fortitude|стойкост[ьи]?)${WE}`, 'i').test(saveHeaderChunk)) save = 'fortitude';
  }
  const checkInline =
    dc === null
      ? (() => {
          const allChecks = [...html.matchAll(/@Check\[(?:[^\]]*?(?:type:)?(fortitude|reflex|will)[^\]]*?dc:(\d+)|[^\]]*?dc:(\d+)[^\]]*?(?:type:)?(fortitude|reflex|will))[^\]]*\]/gi)];
          for (const m of allChecks) {
            const idx = m.index ?? 0;
            const before = html.slice(Math.max(0, idx - 80), idx);
            if (/addiction|зависимост/i.test(m[0]!) || /addiction|зависимост/i.test(before)) continue;
            return m;
          }
          return allChecks[0] ?? null;
        })()
      : null;
  if (dc === null && checkInline) {
    save = (checkInline[1] ?? checkInline[4])!.toLowerCase() as AfflictionSave;
    dc = Number(checkInline[2] ?? checkInline[3]);
  } else if (dc === null) {
    const checkTypeOnly = /@Check\[(?:[^\]]*?(?:type:)?(fortitude|reflex|will))/i.exec(html);
    if (checkTypeOnly) {
      save = checkTypeOnly[1]!.toLowerCase() as AfflictionSave;
    } else {
      const saveLine = /(?:Saving Throw|Спасбросок|Защита)[^\n<]*(?:\n|$|<)/i.exec(html)?.[0] ?? html;
      if (new RegExp(`${WB}(?:reflex|реакци[яиюей]?|рефлекс[ауом]?)`, 'i').test(saveLine)) save = 'reflex';
      else if (new RegExp(`${WB}(?:will|вол[яеию])`, 'i').test(saveLine)) save = 'will';
      else if (new RegExp(`${WB}(?:fortitude|стойкост[ьи]?)${WE}`, 'i').test(saveLine)) save = 'fortitude';
    }
    const dcMatch =
      /(?:Saving Throw|Спасбросок)[^\n<]*?(?:DC|КС|СЛ)\s*(\d+)/i.exec(html) ?? /(?:DC|КС|СЛ)\s*(\d+)/i.exec(html);
    if (dcMatch) dc = Number(dcMatch[1]);
  }
  if (dc === null && typeof options.defaultDc === 'number' && options.defaultDc > 0) dc = options.defaultDc;

  // Onset & Maximum Duration
  const plainLines = html
    .replace(/<\/p>|<\/li>|<\/section>|<\/div>|<\/h[1-6]>|<br\s*\/?>|<hr\s*\/?>/gi, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let onsetSeconds: number | null = null;
  let onsetText = '';
  let maxDurationSeconds: number | null = null;
  let maxDurationText = '';
  const stages: ParsedAfflictionStage[] = [];
  const resolve = options.resolveUuid;

  for (const rawLine of plainLines) {
    const clean = cleanInlineTokens(rawLine, resolve);
    // Останавливаемся перед вторым вариантом в том же описании (например, «Against unholy: Saving Throw...»).
    if (stages.length >= 2 && /^(?:Saving Throw|Спасбросок)\b/i.test(clean)) break;

    // Не пропускаем «Stage 2 as» при слиянии разорванных строк
    if (
      stages.length > 0 &&
      /^(?:on a|if the|если |при )/i.test(clean) &&
      !/^(?:Stage|Стадия|Onset|Начало|Возникновение|Maximum|Макс)/i.test(clean)
    ) {
      continue;
    }
    const onsetMatch = /^(?:Onset|Начало|Возникновение|Проявление|Задержка|Инкубационный период)\s*[:—-]?\s*(.+)$/i.exec(clean);
    if (onsetMatch) {
      const parsed = parseDurationSeconds(onsetMatch[1]!);
      onsetSeconds = parsed.seconds;
      onsetText = parsed.label;
      continue;
    }
    const maxMatch =
      /^(?:Maximum Duration|Max\.?\s*Duration|Макс\.?\s*(?:длительность|продолжительность)|Максимальная\s*(?:длительность|продолжительность)|Максимум\s*(?:длительности|продолжительности))\s*[:—-]?\s*(.+)$/i.exec(
        clean,
      );
    if (maxMatch) {
      const parsed = parseDurationSeconds(maxMatch[1]!);
      maxDurationSeconds = parsed.seconds;
      maxDurationText = parsed.label;
      continue;
    }
    const stageMatch = /^(?:Stage|Стадия)\s*(\d+)\s*[:—-]?\s*(.+)$/i.exec(clean);
    if (stageMatch) {
      const stageNum = Number(stageMatch[1]);
      if (stageNum === 1 && stages.length >= 2) break;
      const bodyRaw = stageMatch[2]!.trim();
      // Склеиваем разорванные фразы вроде «<p><strong>Stage 3</strong> as</p><p><strong>Stage 2</strong>, but ...</p>»
      if (stages.length > 0 && /^(?:as|как)\s*$/i.test(stages[stages.length - 1]!.text)) {
        const prev = stages[stages.length - 1]!;
        const mergedClean = `${prev.text} ${clean}`;
        const tailDur = /[（(]([^()（）]+)[)）]\s*[,;.]*$/.exec(mergedClean);
        const parsedDur = tailDur ? parseDurationSeconds(tailDur[1]!) : { seconds: null, label: '' };
        const rawStageText =
          parsedDur.seconds !== null
            ? mergedClean.replace(/[（(][^()（）]+[)）]\s*[,;.]*$/, '').trim()
            : mergedClean.trim();
        prev.durationSeconds = parsedDur.seconds;
        prev.durationText = parsedDur.label;
        prev.text = localizeStageText(rawStageText);
        prev.conditions = extractConditions(rawLine, resolve);
        prev.damage = extractDamage(rawLine);
        prev.speedPenalty = extractSpeedPenalty(rawLine, prev.text);
        const effs = extractStageEffectUuids(rawLine);
        if (effs.length) prev.effectUuids = [...new Set([...(prev.effectUuids ?? []), ...effs])];
        continue;
      }
      // Пропускаем разорванные хвосты вроде «<p><strong>Stage 3</strong>, the poison ends...</p>»
      if (stages.length > 0 && stageNum === stages[stages.length - 1]!.stage && /^[,.;]/.test(bodyRaw)) {
        const prev = stages[stages.length - 1]!;
        prev.text = `${prev.text} ${localizeStageText(clean)}`.trim();
        const extraConds = extractConditions(rawLine, resolve);
        for (const ec of extraConds) {
          if (!prev.conditions.some((c) => c.slug === ec.slug)) prev.conditions.push(ec);
        }
        continue;
      }
      const tailDur = /[（(]([^()（）]+)[)）]\s*[,;.]*$/.exec(clean);
      const parsedDur = tailDur ? parseDurationSeconds(tailDur[1]!) : { seconds: null, label: '' };
      const rawStageText =
        parsedDur.seconds !== null
          ? bodyRaw.replace(/[（(][^()（）]+[)）]\s*[,;.]*$/, '').trim()
          : bodyRaw;
      const bodyText = localizeStageText(rawStageText || clean);
      const effs = extractStageEffectUuids(rawLine);
      stages.push({
        stage: stageNum,
        durationSeconds: parsedDur.seconds,
        durationText: parsedDur.label,
        conditions: extractConditions(rawLine, resolve),
        damage: extractDamage(rawLine),
        speedPenalty: extractSpeedPenalty(rawLine, bodyText),
        ...(effs.length ? { effectUuids: effs } : {}),
        text: bodyText,
      });
    }
  }

  // Обработка случаев вида «; Stage 1 ...» в одной строке
  if (stages.length === 0) {
    const inlineMatches = html.matchAll(/(?:<strong>\s*)?(?:Stage|Стадия)\s*(\d+)(?:\s*<\/strong>)?\s*([^<\n]*(?:<(?!(?:strong|p|br))[^>]*>[^<\n]*)*)/gi);
    for (const m of inlineMatches) {
      const stageNum = Number(m[1]);
      if (stageNum === 1 && stages.length >= 2) break;
      const rawSeg = m[2] ?? '';
      const clean = cleanInlineTokens(rawSeg, resolve);
      const tailDur = /\(([^()]+)\)\s*\.?$/.exec(clean);
      const parsedDur = tailDur ? parseDurationSeconds(tailDur[1]!) : { seconds: null, label: '' };
      const bodyText = tailDur ? clean.replace(/\([^()]+\)\s*\.?$/, '').trim() : clean;
      const effs = extractStageEffectUuids(rawSeg);
      stages.push({
        stage: stageNum,
        durationSeconds: parsedDur.seconds,
        durationText: parsedDur.label,
        conditions: extractConditions(rawSeg, resolve),
        damage: extractDamage(rawSeg),
        speedPenalty: extractSpeedPenalty(rawSeg, bodyText),
        ...(effs.length ? { effectUuids: effs } : {}),
        text: bodyText,
      });
    }
  }

  // Нормализуем нумерацию стадий 1..N (защита от опечаток вроде Stage 1, Stage 2, Stage 2).
  if (stages.length > 0) {
    stages.forEach((st, idx) => {
      st.stage = idx + 1;
    });
    // Наследование условий/урона для формулировок «как стадия N» / «as stage N».
    for (const st of stages) {
      const refMatch = /(?:как\s+(?:на\s+)?стади[ия]\s*(\d+)|as\s+stage\s*(\d+))/i.exec(st.text);
      if (!refMatch) continue;
      const refNum = Number(refMatch[1] ?? refMatch[2]);
      const base = stages.find((s) => s.stage === refNum);
      if (!base || base.stage === st.stage) continue;
      const merged = new Map<string, number | undefined>();
      for (const c of base.conditions) merged.set(c.slug, c.value);
      for (const c of st.conditions) {
        const prev = merged.get(c.slug);
        if (prev === undefined && !merged.has(c.slug)) merged.set(c.slug, c.value);
        else merged.set(c.slug, c.value !== undefined && (prev === undefined || c.value > prev) ? c.value : prev);
      }
      st.conditions = [...merged.entries()].map(([slug, value]) => (value !== undefined ? { slug, value } : { slug }));
      if (!st.damage && base.damage) st.damage = base.damage;
      if (!st.speedPenalty && base.speedPenalty) st.speedPenalty = base.speedPenalty;
    }
  } else if ((traitSet.has('curse') || traitSet.has('disease') || kind === 'curse') && looksLikeAffliction([html], traits)) {
    // Бесстадийные проклятия и болезни (например, Проклятие вервольфа, Проклятие моряка, Пагубное потребление).
    const failLines: { raw: string; clean: string }[] = [];
    let critFailLine: { raw: string; clean: string } | null = null;
    for (const rawLine of plainLines) {
      const clean = cleanInlineTokens(rawLine, resolve);
      if (/^(?:Critical Failure|Критический провал|Крит\.?\s*провал)\s*[:—-]/i.test(clean)) {
        critFailLine = {
          raw: rawLine,
          clean: clean.replace(/^(?:Critical Failure|Критический провал|Крит\.?\s*провал)\s*[:—-]\s*/i, '').trim(),
        };
      } else if (/^(?:Failure|Провал)\s*[:—-]/i.test(clean)) {
        failLines.push({
          raw: rawLine,
          clean: clean.replace(/^(?:Failure|Провал)\s*[:—-]\s*/i, '').trim(),
        });
      }
    }
    if (failLines.length > 0) {
      const f = failLines[0]!;
      stages.push({
        stage: 1,
        durationSeconds: null,
        durationText: '',
        conditions: extractConditions(f.raw, resolve),
        damage: extractDamage(f.raw),
        speedPenalty: extractSpeedPenalty(f.raw, f.clean),
        text: f.clean,
      });
      if (critFailLine) {
        stages.push({
          stage: 2,
          durationSeconds: null,
          durationText: '',
          conditions: extractConditions(critFailLine.raw, resolve),
          damage: extractDamage(critFailLine.raw),
          speedPenalty: extractSpeedPenalty(critFailLine.raw, critFailLine.clean),
          text: critFailLine.clean,
        });
      }
    } else {
      const bodyRaw = plainLines.filter((rawLine) => {
        const clean = cleanInlineTokens(rawLine, resolve);
        return (
          clean.length > 0 &&
          !/^(?:Saving Throw|Спасбросок|Trigger|Триггер|Frequency|Частота|Critical Success|Критический успех|Success|Успех|Дистанция|Цели|Сотворение|Обычаи|Длительность|Защита)\b/i.test(
            clean,
          ) &&
          !/^Это проклятие действует только/i.test(clean)
        );
      });
      const joinedRaw = bodyRaw.join(' ');
      const joinedClean = bodyRaw
        .map((l) => cleanInlineTokens(l, resolve).replace(/^(?:Effect|Эффект)\s*[:—-]?\s*/i, '').trim())
        .filter(Boolean)
        .join(' ');
      if (joinedClean) {
        stages.push({
          stage: 1,
          durationSeconds: null,
          durationText: '',
          conditions: extractConditions(joinedRaw, resolve),
          damage: extractDamage(joinedRaw),
          speedPenalty: extractSpeedPenalty(joinedRaw, joinedClean),
          text: joinedClean,
        });
      }
    }
  }

  if (stages.length === 0 && !looksLikeAffliction([html], traits)) return null;

  return {
    name,
    kind,
    save,
    dc,
    virulent,
    onsetSeconds,
    onsetText,
    maxDurationSeconds,
    maxDurationText,
    stages,
    sourceUuid: uuid,
  };
}
