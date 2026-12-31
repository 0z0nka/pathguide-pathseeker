/**
 * Броски «для себя»: результат никуда не уходит, только история на телефоне.
 * Общие для вкладки «Кубики» и окна разбивки числа из листа: бросок из навыка показывается на месте
 * и попадает в ту же историю .
 */
const HISTORY_KEY = 'pathseeker.dice';
const KEPT = 50;

export interface DamageRollPart {
  label: string;
  type: string;
  total: number;
  results: number[];
  faces: number;
  detail?: string;
  persistent?: boolean;
  formula?: string;
}

export interface DiceRoll {
  at: number;
  label: string;
  faces: number;
  count: number;
  modifier: number;
  results: number[];
  total: number;
  /** Подробная расшифровка формулы (например, для крита: «2 × (3 + 4)»). */
  detail?: string;
  /** Разбивка по типам урона (дробящий + точный, рубящий + огонь и т.д.). */
  parts?: DamageRollPart[];
  /** Урон поднят до 1: по правилам урон после штрафов не бывает меньше 1. */
  raised?: boolean;
}

function random(max: number): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return (values[0]! % max) + 1;
}

function load(): DiceRoll[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? (parsed as DiceRoll[]) : [];
  } catch {
    return [];
  }
}

class Dice {
  history = $state<DiceRoll[]>(load());

  roll(faces: number, count: number, modifier: number, label: string): DiceRoll {
    const results = Array.from({ length: Math.max(1, count) }, () => random(faces));
    const total = results.reduce((sum, value) => sum + value, 0) + modifier;
    const signedModifier = modifier ? (modifier < 0 ? `−${Math.abs(modifier)}` : `+${modifier}`) : '';
    const entry: DiceRoll = { at: Date.now(), label: label || `${count}d${faces}${signedModifier}`, faces, count, modifier, results, total };
    return this.keep(entry);
  }

  /**
   * Бросок по формуле урона из листа: «1d8 + 4 рубящий», «2d6 + 1d4 + 3», «2 × (1d8 + 4)».
   * Типы урона разбираются в parts; bonus — свой бонус игрока.
   */
  rollFormula(formula: string, label: string, bonus = 0, options: { damage?: boolean; roll?: (faces: number) => number } = {}): DiceRoll {
    const evaluated = evaluateFormula(formula, options.roll);
    const { total, results, faces, detail } = evaluated;
    const sum = results.reduce((all, value) => all + value, 0);
    const raw = total + bonus;
    // Урон после штрафов — не меньше 1 (Player Core), как в Ложе. Атака может быть и отрицательной.
    const raised = Boolean(options.damage) && raw < 1;
    const finalTotal = raised ? 1 : raw;
    const parts = evaluated.parts ? evaluated.parts.map((p) => ({ ...p, results: [...p.results] })) : undefined;
    if (parts && parts.length > 0) {
      const targetPart = parts.find((p) => !p.persistent) ?? parts[0]!;
      targetPart.total += bonus;
      if (raised) targetPart.total += finalTotal - raw;
    }
    const entry: DiceRoll = {
      at: Date.now(),
      label,
      faces,
      count: results.length,
      modifier: total + bonus - sum,
      results,
      total: finalTotal,
      ...(detail ? { detail } : {}),
      ...(parts && parts.length > 0 ? { parts } : {}),
      ...(raised ? { raised } : {}),
    };
    return this.keep(entry);
  }

  private keep(entry: DiceRoll): DiceRoll {
    this.history = [entry, ...this.history].slice(0, KEPT);
    this.save();
    return entry;
  }

  clear(): void {
    this.history = [];
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.history));
    } catch {
      // не сохранилась — история до перезапуска
    }
  }
}

export const dice = new Dice();

const DAMAGE_TYPE_LABELS: Record<string, string> = {
  bludgeoning: 'дробящий',
  piercing: 'колющий',
  slashing: 'рубящий',
  precision: 'точный',
  splash: 'брызги',
  fire: 'огонь',
  cold: 'холод',
  acid: 'кислота',
  electricity: 'электричество',
  sonic: 'звук',
  poison: 'яд',
  mental: 'ментальный',
  force: 'сила',
  spirit: 'духовный',
  vitality: 'жизненность',
  void: 'пустота',
  bleed: 'кровотечение',
  healing: 'лечение',
  untyped: 'урон',
};

function normalizeTypeLabel(raw: string): { type: string; label: string; persistent: boolean } {
  const clean = raw.replace(/[\[\]]/g, '').trim().toLowerCase();
  const words = clean.split(/[\s,]+/).filter(Boolean);
  const persistent = words.includes('persistent') || clean.includes('продолж');
  const slug = words.find((w) => w in DAMAGE_TYPE_LABELS);
  if (slug) return { type: slug, label: DAMAGE_TYPE_LABELS[slug]!, persistent };
  for (const [k, ru] of Object.entries(DAMAGE_TYPE_LABELS)) {
    if (clean === ru || (ru.length >= 4 && clean.startsWith(ru.slice(0, 4)))) return { type: k, label: clean, persistent };
  }
  return { type: clean || 'untyped', label: clean || 'урон', persistent };
}

function evalSimpleFormula(formula: string, roll: (faces: number) => number): { total: number; results: number[]; faces: number; detail?: string; exprText: string } {
  const results: number[] = [];
  let faces = 0;
  const normalized = formula
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/×/g, '*')
    .replace(/[−–]/g, '-')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')');
  const withDice = normalized.replace(/(?<![a-zа-яё])(\d*)[dдк](\d+)/gi, (_match, count: string, sides: string) => {
    const n = Math.max(1, Math.min(100, Number(count || 1)));
    const f = Math.max(1, Math.min(1000, Number(sides)));
    if (!faces) faces = f;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const value = roll(f);
      results.push(value);
      sum += value;
    }
    return ` ${sum} `;
  });
  const tokens: string[] = withDice.match(/\d+|[-+*/()]/g) ?? [];
  let position = 0;
  const peek = (): string | undefined => tokens[position];
  const next = (): string | undefined => tokens[position++];
  const primary = (): number => {
    const token = next();
    if (token === '(') {
      const value = sum();
      if (peek() === ')') next();
      return value;
    }
    if (token === '-') return -primary();
    if (token === '+') return primary();
    const value = Number(token);
    return Number.isFinite(value) ? value : 0;
  };
  const product = (): number => {
    let value = primary();
    while (peek() === '*' || peek() === '/' || peek() === '(') {
      const op = peek() === '(' ? '*' : next();
      const right = primary();
      value = op === '/' ? Math.floor(value / (right || 1)) : value * right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = product();
      value = op === '-' ? value - right : value + right;
    }
    return value;
  };
  let total = 0;
  while (position < tokens.length) {
    const before = position;
    total += sum();
    if (position === before) position++;
  }
  const hasMultiply = tokens.includes('*') || tokens.includes('/');
  const exprText = tokens
    .join(' ')
    .replace(/ \* /g, ' × ')
    .replace(/ - /g, ' − ')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')');
  const detail = hasMultiply ? exprText : undefined;
  return { total, results, faces: faces || 6, exprText, ...(detail ? { detail } : {}) };
}

/** Снять сбалансированные внешние скобки: `(2d8 + 2)` → `2d8 + 2`. */
function unwrapParens(text: string): string {
  let s = text.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth === 0 && i < s.length - 1) {
          balanced = false;
          break;
        }
      }
    }
    if (!balanced || depth !== 0) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

/** Разделяет выражение на слагаемые верхнего уровня с сохранением знака (`+` / `-`). */
function splitTopLevelAddends(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let bDepth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '[') bDepth++;
    else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
    if (depth === 0 && bDepth === 0 && (ch === '+' || ch === '-') && cur.trim() && !/[+\-*/]$/.test(cur.trim())) {
      parts.push(cur.trim());
      cur = ch === '-' ? '-' : '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Разворачивает внешний `N * (...)` только для этого выражения; возвращает `{ expr, mult }`. */
function peelOuterMultiplier(text: string): { expr: string; mult: number } {
  let cur = unwrapParens(text);
  let mult = 1;
  while (true) {
    const m = /^(\d+)\s*\*\s*\(([\s\S]+)\)$/.exec(cur);
    if (!m) break;
    const inner = m[2]!;
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '(') depth++;
      else if (inner[i] === ')') {
        depth--;
        if (depth < 0 || (depth === 0 && i < inner.length - 1)) {
          balanced = false;
          break;
        }
      }
    }
    if (!balanced || depth !== 0) break;
    mult *= Math.max(1, Number(m[1]));
    cur = unwrapParens(inner);
  }
  return { expr: cur, mult };
}

interface ParsedSegment {
  expr: string;
  typeRaw: string;
  multiplier: number;
  persistent?: boolean;
}

/** Извлечь подкомпоненты [precision] / [splash] внутри тела инстанса с учётом вложенных `N * (...)`. */
function extractSubcomponents(bodyText: string, baseTypeRaw: string, outerMult: number, basePersistent: boolean): ParsedSegment[] {
  const { expr, mult } = peelOuterMultiplier(bodyText);
  const totalMult = outerMult * mult;
  const addends = splitTopLevelAddends(expr);
  if (addends.length <= 1) {
    const single = expr || bodyText.trim();
    const compMatch = /\[(precision|splash)\]/i.exec(single);
    if (compMatch) {
      const clean = single.replace(/\[(precision|splash)\]/gi, '').trim();
      if (clean) return [{ expr: clean, typeRaw: compMatch[1]!, multiplier: totalMult, persistent: basePersistent }];
    }
    return [{ expr: single, typeRaw: baseTypeRaw, multiplier: totalMult, persistent: basePersistent }];
  }
  const baseTerms: string[] = [];
  const subSegments: ParsedSegment[] = [];
  for (const term of addends) {
    const peeledTerm = peelOuterMultiplier(term);
    const nestedAddends = splitTopLevelAddends(peeledTerm.expr);
    if (nestedAddends.length > 1 && /\[(precision|splash)\]/i.test(term)) {
      const sub = extractSubcomponents(term, baseTypeRaw, totalMult, basePersistent);
      for (const s of sub) {
        if (s.typeRaw.toLowerCase() === 'precision' || s.typeRaw.toLowerCase() === 'splash') {
          subSegments.push(s);
        } else {
          const rel = Math.max(1, Math.round(s.multiplier / totalMult));
          if (rel > 1) {
            const needParens = /[+\-\s]/.test(s.expr);
            baseTerms.push(needParens ? `${rel} * (${s.expr})` : `${rel} * ${s.expr}`);
          } else {
            baseTerms.push(s.expr);
          }
        }
      }
      continue;
    }
    const compMatch = /\[(precision|splash)\]/i.exec(term);
    if (compMatch) {
      const cleanTerm = term.replace(/\[(precision|splash)\]/gi, '').trim();
      if (cleanTerm) subSegments.push({ expr: cleanTerm, typeRaw: compMatch[1]!, multiplier: totalMult, persistent: basePersistent });
    } else if (/\[(precision|splash)\]/i.test(term) === false && /\[/.test(term) && /\(([\s\S]+)\)/.test(term)) {
      // Рекурсия на случай вложенных скобок с множителем внутри одного из слагаемых
      const sub = extractSubcomponents(term, baseTypeRaw, totalMult, basePersistent);
      if (sub.length > 1) {
        for (const s of sub) {
          if (s.typeRaw.toLowerCase() === 'precision' || s.typeRaw.toLowerCase() === 'splash') subSegments.push(s);
          else {
            const rel = Math.max(1, Math.round(s.multiplier / totalMult));
            baseTerms.push(rel > 1 ? `${rel} * (${s.expr})` : s.expr);
          }
        }
      } else {
        baseTerms.push(term);
      }
    } else {
      baseTerms.push(term);
    }
  }
  if (!subSegments.length) {
    return [{ expr: expr || bodyText.trim(), typeRaw: baseTypeRaw, multiplier: totalMult, persistent: basePersistent }];
  }
  const out: ParsedSegment[] = [];
  const baseExpr = baseTerms.map((t, i) => (i > 0 && !t.startsWith('-') ? `+ ${t}` : t)).join(' ').trim();
  if (baseExpr) out.push({ expr: baseExpr, typeRaw: baseTypeRaw, multiplier: totalMult, persistent: basePersistent });
  out.push(...subSegments);
  return out;
}

/** Разбивает строку формулы на верхнеуровневые инстансы урона (по запятой или `+` вне скобок после метки типа). */
function splitTopLevelInstances(text: string): string[] {
  const chunks: string[] = [];
  let depth = 0;
  let bDepth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '[') bDepth++;
    else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
    if (depth === 0 && bDepth === 0 && (ch === ',' || (ch === '+' && /(?:[а-яё]{2,}|\])\s*$/i.test(cur)))) {
      if (cur.trim()) chunks.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

function splitFormulaSegments(formula: string): ParsedSegment[] | null {
  const rawText = formula.trim().replace(/×/g, '*');
  const peeled = peelOuterMultiplier(rawText);
  const outerMult = peeled.mult;
  const text = peeled.expr;

  const chunks = splitTopLevelInstances(text);
  const out: ParsedSegment[] = [];
  for (const chunk of chunks) {
    // 1) Хвостовой тег PF2e: `(body)[type,material]` или `1d8[piercing]`
    const bracketEnd = /^([\s\S]+?)\[([^\]]+)\]$/.exec(chunk);
    if (bracketEnd) {
      const body = bracketEnd[1]!.trim();
      const tag = bracketEnd[2]!.trim();
      const norm = normalizeTypeLabel(tag);
      out.push(...extractSubcomponents(body, tag, outerMult, norm.persistent));
      continue;
    }
    // 2) Русская метка типа в конце: `1d8 + 4 рубящий`, `2 * (1d4 + 4) дробящий`
    const ruEnd = /^([\s\S]*?)\s+([а-яё]{3,}(?:\s+[а-яё]{3,})?)$/i.exec(chunk);
    if (ruEnd && ruEnd[1]!.trim()) {
      const candidate = ruEnd[2]!.trim();
      const norm = normalizeTypeLabel(candidate);
      if (norm.type !== candidate.toLowerCase() || candidate.toLowerCase() in DAMAGE_TYPE_LABELS || Object.values(DAMAGE_TYPE_LABELS).includes(candidate.toLowerCase())) {
        out.push(...extractSubcomponents(ruEnd[1]!.trim(), candidate, outerMult, norm.persistent));
        continue;
      }
    }
    // 3) Нет явного типа, но внутри есть теги `[precision]`/`[splash]`
    if (/\[(precision|splash)\]/i.test(chunk)) {
      out.push(...extractSubcomponents(chunk, 'untyped', outerMult, false));
      continue;
    }
    return null;
  }
  return out.length > 0 ? out : null;
}

/**
 * Считает формулу урона: кубики бросаются, остальное — числа, + − × / и скобки. Поддерживает один и несколько типов урона
 * («1d8 + 4 рубящий», «2d4 + 3 дробящий + 1d8 точный», «(2 * (2d8 + 2 + 3d6[precision]))[slashing]»).
 */
export function evaluateFormula(
  formula: string,
  roll: (faces: number) => number = random,
): { total: number; results: number[]; faces: number; detail?: string; parts?: DamageRollPart[] } {
  const segments = splitFormulaSegments(formula);
  if (segments && segments.length > 0) {
    const parts: DamageRollPart[] = [];
    const allResults: number[] = [];
    let grandTotal = 0;
    let firstFaces = 0;
    for (const seg of segments) {
      const { type, label, persistent: normPers } = normalizeTypeLabel(seg.typeRaw);
      const persistent = Boolean(seg.persistent || normPers);
      if (persistent) {
        const cleanFormula = seg.expr.replace(/\[[^\]]*\]/g, '').trim();
        parts.push({ label, type, total: 0, results: [], faces: 0, persistent: true, formula: cleanFormula });
        continue;
      }
      const ev = evalSimpleFormula(seg.expr, roll);
      const mult = seg.multiplier;
      const partTotal = ev.total * mult;
      if (!firstFaces && ev.faces) firstFaces = ev.faces;
      allResults.push(...ev.results);
      grandTotal += partTotal;
      const partDetail =
        mult > 1
          ? `${mult} × ${ev.exprText.includes(' ') ? `(${ev.exprText})` : ev.exprText}`
          : ev.detail;
      parts.push({ label, type, total: partTotal, results: ev.results, faces: ev.faces, ...(partDetail ? { detail: partDetail } : {}) });
    }
    const detail = parts.map((p) => (p.persistent ? `${p.formula ?? ''} ${p.label} (продолж.)`.trim() : `${p.total} ${p.label}`)).join(' + ');
    const single = parts.length === 1 && parts[0]!.detail ? parts[0]!.detail : detail;
    return { total: grandTotal, results: allResults, faces: firstFaces || 6, detail: single, parts };
  }
  const { exprText: _exprText, ...rest } = evalSimpleFormula(formula, roll);
  return rest;
}

/** «natural 20!» / «natural 1» у одиночного d20. */
export const natural = (roll: DiceRoll): string => (roll.faces === 20 && roll.count === 1 ? (roll.results[0] === 20 ? 'natural 20!' : roll.results[0] === 1 ? 'natural 1' : '') : '');
