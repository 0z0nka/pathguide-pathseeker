/**
 * Тексты заклинаний, черт, импульсов и действий (включая масштабирование по уровню):
 *  - ранг в строках-бросках заклинаний: «@Damage[(@item.rank)d4[persistent,fire]]» на 3 ранге — «3d4»;
 *  - формулы от уровня и атрибутов персонажа (кинетик и все классы): «@Damage[(ceil(@actor.level/2)d8)[bludgeoning]]» — «3d8»;
 *  - блок усиления (заклинания «Усиление (+1)») и блок роста по уровню (импульсы/черты «Уровень (+2)», «Уровень (3-й)»);
 *  - «+N за ранг/уровень»: всё, что в строке усиления растёт «на X», умножается на число шагов.
 * Здесь только разбор текста: что показать и как — решает карточка (card.ts) и экран.
 */

/** КС по уровню (Руководство Ведущего, 0–25). */
const LEVEL_DC_TABLE = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

function standardLevelDc(level: number): number {
  const idx = Math.max(0, Math.min(LEVEL_DC_TABLE.length - 1, Math.trunc(Number(level) || 0)));
  return LEVEL_DC_TABLE[idx]!;
}

/** Данные персонажа и предмета для раскрытия формул в описаниях (@actor.level, модификаторы, КС класса, флаги). */
export interface FormulaContext {
  /** Уровень актёра (в Библиотеке без актёра — минимальный уровень самой черты/действия). */
  level: number;
  /** true — карточка открыта из листа конкретного актёра; false — из общей Библиотеки. */
  fromActor: boolean;
  /** Базовый уровень самого предмета/черты (если известен). */
  itemLevel?: number | null;
  /** Ранг заклинания, если есть. */
  rank?: number | null;
  /** Модификаторы атрибутов: str, dex, con, int, wis, cha. */
  abilities?: Record<string, number>;
  /** Ранги владения навыками (0–4): athletics, nature, religion и т. д. */
  skillRanks?: Record<string, number>;
  /** Сложности (КС) по ключу against: kineticist, class, spell, class-spell, inventor и т. д. */
  dcs?: Record<string, number>;
  /** Флаги/выборы актёра и предмета (например, thermalNimbus, inventorExplode, realmDamage). */
  flags?: Record<string, string | number>;
  /** Значение счётчика эффекта/состояния (@item.badge.value). */
  badgeValue?: number | null;
  /** Макс. очков фокуса. */
  focusMax?: number | null;
  /** Уровень и КС хозяина (для спутников и фамильяров). */
  masterLevel?: number | null;
  masterClassOrSpellDc?: number | null;
  /** Параметры самого предмета (для оружия вроде Drake Rifle). */
  itemDamageDice?: number | null;
  itemDamageType?: string | null;
  /** Уровень источника эффекта (@item.origin.level / @item.grantedBy.level). */
  originLevel?: number | null;
}

const ABILITY_SHORT_RU: Record<string, string> = {
  str: 'Сил',
  dex: 'Лов',
  con: 'Тел',
  int: 'Инт',
  wis: 'Мдр',
  cha: 'Хар',
};

/** Подставляет ранг в формулы вставок (@item.rank, @item.level, @item.baseRank) и упрощает их до чисел. */
export function withRank(html: string, rank: number, baseRank: number): string {
  if (!html.includes('@item.')) return html;
  const body = String.raw`((?:[^\[\]]|\[[^\[\]]*\])*)`;
  const inline = new RegExp(String.raw`(@(?:Damage|Check|Template)\[)${body}(\])|(\[\[\/\w+\s+)([^\]]*)(\]\])`, 'g');
  return html.replace(inline, (whole, open: string | undefined, inner: string | undefined, close: string | undefined, rOpen: string | undefined, rInner: string | undefined, rClose: string | undefined) => {
    const text = open !== undefined ? (inner ?? '') : (rInner ?? '');
    if (!text.includes('@item.')) return whole;
    const replaced = text
      .replace(/@item\.baseRank\b/g, String(baseRank))
      .replace(/@item\.(?:rank|level)\b/g, String(rank));
    const simple = simplifyFormulas(replaced);
    return open !== undefined ? `${open}${simple}${close}` : `${rOpen}${simple}${rClose}`;
  });
}

function resolveVariable(expr: string, ctx: FormulaContext): string {
  const effectiveLevel = Math.max(1, Math.trunc(ctx.level || 1));
  const itemLevel = Math.max(1, Math.trunc(ctx.itemLevel ?? effectiveLevel));
  const originLevel = Math.max(1, Math.trunc(ctx.originLevel ?? effectiveLevel));
  const masterLevel = Math.max(1, Math.trunc(ctx.masterLevel ?? effectiveLevel));
  const masterDc = ctx.masterClassOrSpellDc ?? ctx.dcs?.['class-spell'] ?? ctx.dcs?.['class'];
  const classOrSpellDc = ctx.dcs?.['class-spell'] ?? ctx.dcs?.['class'] ?? ctx.dcs?.['spell'];
  const badgeVal = Math.max(1, Math.trunc(ctx.badgeValue ?? 1));

  let out = expr
    .replace(/@actor\.master\.attributes\.classOrSpellDC\.value\b/g, masterDc !== undefined ? String(masterDc) : String(standardLevelDc(masterLevel)))
    .replace(/@actor\.system\.attributes\.classOrSpellDC\.value\b/g, classOrSpellDc !== undefined ? String(classOrSpellDc) : String(standardLevelDc(effectiveLevel)))
    .replace(/@actor\.master\.level\b/g, String(masterLevel))
    .replace(/@item\.origin\.level\b/g, String(originLevel))
    .replace(/@item\.grantedBy\.level\b/g, String(originLevel))
    .replace(/@item\.badge\.value\b/g, String(badgeVal))
    .replace(/@actor\.system\.resources\.focus\.max\b/g, String(Math.max(1, Math.trunc(ctx.focusMax ?? 1))))
    .replace(/@item\.system\.damage\.dice\b/g, String(Math.max(1, Math.trunc(ctx.itemDamageDice ?? 1))))
    .replace(/@item\.system\.damage\.damageType\b/g, ctx.itemDamageType || 'untyped')
    .replace(/@actor\.system\.sneakAttackDamage\.number\b/g, String(Math.max(1, Math.ceil(effectiveLevel / 6))))
    .replace(/@(?:actor|self)\.level\b/g, String(effectiveLevel))
    .replace(/@item\.(?:level|rank)\b/g, String(ctx.rank ?? itemLevel));

  out = out.replace(/@actor\.(?:system\.)?abilities\.([a-z]{3})\.mod\b/g, (_, ab: string) => {
    const val = ctx.abilities?.[ab];
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return ctx.fromActor ? '0' : (ABILITY_SHORT_RU[ab] ?? ab);
  });

  out = out.replace(/@actor\.(?:system\.)?skills\.([a-z-]+)\.rank\b/g, (_, sk: string) => {
    const val = ctx.skillRanks?.[sk];
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return '1';
  });

  // Флаги и выборы (тип урона термального нимба, взрыва изобретателя, дракона и т. п.).
  out = out.replace(/@(?:actor|item)\.flags\.[\w.-]+/g, (token) => {
    if (ctx.flags) {
      if (token in ctx.flags) return String(ctx.flags[token]);
      const shortKey = token.split('.').slice(-2).join('.');
      if (shortKey in ctx.flags) return String(ctx.flags[shortKey]);
      const leaf = token.split('.').pop() ?? '';
      if (leaf in ctx.flags) return String(ctx.flags[leaf]);
    }
    if (token.includes('inventor.explode')) return 'fire';
    if (token.includes('thermalNimbus')) return 'fire';
    return 'untyped';
  });

  return out;
}

/**
 * Раскрывает формулы в описании (урон, проверки, броски [[/r ...]]) по контексту актёра или базовому уровню черты.
 * Поддерживает все формулы кинетика (@actor.level, floor, ceil, max, ternary), модификаторы атрибутов,
 * КС класса/заклинаний (against:kineticist / against:class / against:spell / dc:resolve(...) / dc:@self.level).
 */
export function resolveActorFormulas(html: string, ctx: FormulaContext): string {
  if (!html) return html;
  if (!html.includes('@') && !html.includes('[[')) return html;

  const body = String.raw`((?:[^\[\]]|\[[^\[\]]*\])*)`;
  const inline = new RegExp(
    String.raw`(@(Damage|Check|Template)\[)${body}(\])|(\[\[\/(\w+)\s+)${body}(\]\])`,
    'g',
  );

  return html.replace(
    inline,
    (
      whole,
      atOpen: string | undefined,
      atKind: string | undefined,
      atInner: string | undefined,
      atClose: string | undefined,
      rOpen: string | undefined,
      rCmd: string | undefined,
      rInner: string | undefined,
      rClose: string | undefined,
    ) => {
      if (atOpen !== undefined && atKind !== undefined) {
        const inner = atInner ?? '';
        if (atKind === 'Check') {
          return `${atOpen}${resolveCheckBody(inner, ctx)}${atClose}`;
        }
        if (atKind === 'Damage') {
          if (!/@|floor\(|ceil\(|max\(|min\(|ternary\(|gte\(|lte\(|gt\(|lt\(|eq\(/i.test(inner)) return whole;
          const [exprPart = '', ...rest] = inner.split('|');
          const resolvedExpr = simplifyDamageFormula(resolveVariable(exprPart, ctx));
          const tail = rest.length ? `|${rest.join('|')}` : '';
          return `${atOpen}${resolvedExpr}${tail}${atClose}`;
        }
        if (atKind === 'Template') {
          if (!inner.includes('@')) return whole;
          return `${atOpen}${simplifyFormulas(resolveVariable(inner, ctx))}${atClose}`;
        }
        return whole;
      }

      if (rOpen !== undefined && rCmd !== undefined) {
        if (rCmd === 'act') return whole;
        const inner = rInner ?? '';
        if (!/@|floor\(|ceil\(|max\(|min\(|ternary\(|gte\(|lte\(|gt\(|lt\(|eq\(/i.test(inner)) return whole;
        const [formulaPart = '', ...flavorParts] = inner.split('#');
        const resolved = simplifyDamageFormula(resolveVariable(formulaPart, ctx));
        const tail = flavorParts.length ? `#${flavorParts.join('#')}` : '';
        return `${rOpen}${resolved}${tail}${rClose}`;
      }
      return whole;
    },
  );
}

function resolveCheckBody(body: string, ctx: FormulaContext): string {
  const parts = body.split('|');
  let hasExplicitDc = false;
  let adjustment = 0;
  let againstKey: string | null = null;

  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key === 'adjustment') {
      const n = Number(val);
      if (Number.isFinite(n)) adjustment = n;
    } else if (key === 'against' || key === 'aganinst') {
      againstKey = val.toLowerCase();
    }
  }

  const nextParts = parts.map((part) => {
    const colon = part.indexOf(':');
    if (colon < 0) return part;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (key !== 'dc') return part;

    if (/^\d+$/.test(val)) {
      hasExplicitDc = true;
      return part;
    }
    if (/^@self\.level$/i.test(val) || /^@actor\.level$/i.test(val)) {
      if (ctx.fromActor) {
        hasExplicitDc = true;
        return `dc:${standardLevelDc(ctx.level) + adjustment}`;
      }
      return part;
    }
    const resMatch = /^resolve\(([\s\S]+)\)$/i.exec(val);
    if (resMatch) {
      if (!ctx.fromActor && /@actor\.|@self\./i.test(resMatch[1]!)) return part;
      const simplified = simplifyFormulas(resolveVariable(resMatch[1]!, ctx)).replace(/^\((.*)\)$/, '$1').trim();
      const evaluated = Number(simplified);
      if (Number.isFinite(evaluated) && evaluated > 0) {
        hasExplicitDc = true;
        return `dc:${Math.trunc(evaluated) + adjustment}`;
      }
    }
    return part;
  });

  if (!hasExplicitDc && ctx.fromActor && againstKey && ctx.dcs) {
    const dcVal =
      ctx.dcs[againstKey] ??
      (againstKey === 'class-dc' ? ctx.dcs['class'] : undefined) ??
      (againstKey === 'class-spell' ? (ctx.dcs['class-spell'] ?? ctx.dcs['class'] ?? ctx.dcs['spell']) : undefined);
    if (typeof dcVal === 'number' && Number.isFinite(dcVal) && dcVal > 0) {
      nextParts.push(`dc:${Math.trunc(dcVal) + adjustment}`);
    }
  }

  return nextParts.join('|');
}

function simplifyDamageFormula(formula: string): string {
  // Исправляем опечатки в переводах: длинное тире «—» вместо минуса и потерянную «)» перед dN (psi-catastrophe).
  const normalized = formula.replace(/[—–−]/g, '-');
  let simplified = simplifyFormulas(normalized);
  // Если после упрощения внутренних скобок осталась незакрытая «(» прямо перед dN (вида «(1+11d6»), закрываем её и пересчитываем.
  const openCount = (simplified.match(/\(/g) ?? []).length;
  const closeCount = (simplified.match(/\)/g) ?? []).length;
  if (openCount === closeCount + 1 && /\([^()]+d\d+(?![^()]*\))/i.test(simplified)) {
    simplified = simplifyFormulas(simplified.replace(/(\([^()]+)(d\d+)(?![^()]*\))/i, '$1)$2'));
  }
  // Убираем лишние внешние скобки вокруг готовых костей и имён атрибутов (в Библиотеке).
  return simplified
    .replace(/\(\s*(\d+d\d+(?:\s*[+\-]\s*\d+)?)\s*\)/gi, '$1')
    .replace(/\{\s*(\d+(?:d\d+)?(?:\s*[+\-]\s*\d+)?)\s*\}/gi, '$1')
    .replace(/\(\s*(\d+)\s*\)/g, '$1')
    .replace(/\(\s*(Сил|Лов|Тел|Инт|Мдр|Хар)\s*\)/g, '$1');
}

/** Арифметика в формулах после подстановки: «(2+(3 -1))d6» → «4d6», «((3)d6+(3)*4)» → «(3d6+12)». */
export function simplifyFormulas(formula: string): string {
  let current = formula.replace(/[—–−]/g, '-');
  for (let guard = 0; guard < 30; guard++) {
    const next = current
      // Фигурные скобки с числами и знаками: «{4*3}» → «12».
      .replace(/\{\s*(-?\d+(?:\.\d+)?(?:\s*[-+*/]\s*-?\d+(?:\.\d+)?)*)\s*\}/g, (whole, inner: string) => {
        const value = evaluate(inner, false);
        return value === null ? whole : String(value);
      })
      // Сравнения и выбор: gte(8,9) → 0, ternary(0,2,1) → 1 («Пылающий клинок», «Шипы розы», импульсы 18 ур.).
      .replace(/\b(gte|gt|lte|lt|eq)\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g, (_, op: string, a: string, b: string) => {
        const x = Number(a);
        const y = Number(b);
        return String(Number(op === 'gte' ? x >= y : op === 'gt' ? x > y : op === 'lte' ? x <= y : op === 'lt' ? x < y : x === y));
      })
      .replace(/\bternary\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g, (_, test: string, yes: string, no: string) => (Number(test) ? yes : no))
      // Функции с числами: floor(2.5), ceil(3/2), max(1,2), min(4,3) — деление внутри точное, округляет сама функция.
      .replace(/\b(floor|ceil|round|max|min)\(\s*(-?\d+(?:\.\d+)?(?:\s*[-+*/]\s*-?\d+(?:\.\d+)?)*(?:\s*,\s*-?\d+(?:\.\d+)?(?:\s*[-+*/]\s*-?\d+(?:\.\d+)?)*)*)\s*\)/g, (_, name: string, args: string) => {
        const values = args.split(',').map((arg) => evaluate(arg, true));
        if (values.some((value) => value === null)) return _;
        const list = values as number[];
        const result =
          name === 'floor'
            ? Math.floor(list[0]!)
            : name === 'ceil'
              ? Math.ceil(list[0]!)
              : name === 'round'
                ? Math.round(list[0]!)
                : name === 'max'
                  ? Math.max(...list)
                  : Math.min(...list);
        return String(result);
      })
      // Скобки только с числами и знаками: «(3 -1)» → «2», «(4)» → «4», «(0.5 * 1 * 4)» → «2».
      // Никогда не снимаем скобки самой функции («ceil(1)», «floor(2)», «max(0,1)»).
      .replace(/\(\s*(-?\d+(?:\.\d+)?(?:\s*[-+*/]\s*-?\d+(?:\.\d+)?)*)\s*\)/g, (whole, inner: string, offset: number, str: string) => {
        const before = str.slice(0, offset);
        if (/\b(?:floor|ceil|round|max|min|ternary|gte|gt|lte|lt|eq)\s*$/i.test(before)) return whole;
        const insideRounding = /\b(?:floor|ceil|round)\s*\(/i.test(before);
        const value = evaluate(inner, insideRounding);
        return value === null ? whole : String(value);
      })
      // Умножение и деление чисел вне костей: «3*4» → «12», «0.5*4» → «2» (но не «2d6*2» и не преждевременно внутри ceil/floor/round).
      .replace(/(^|[^\dd.])(\d+(?:\.\d+)?)\s*([*/])\s*(\d+(?:\.\d+)?)(?![\dd.])/gi, (whole, lead: string, a: string, op: string, b: string, offset: number, str: string) => {
        const before = str.slice(0, offset + lead.length);
        const insideRounding = /\b(?:floor|ceil|round)\s*\(/i.test(before);
        const hasMoreMulDiv = /^\s*[*/]/.test(str.slice(offset + whole.length));
        if (op === '*') {
          const prod = Number(a) * Number(b);
          const clean = Number.isInteger(prod) ? prod : insideRounding || hasMoreMulDiv ? Number(prod.toFixed(6)) : Math.floor(prod);
          return `${lead}${clean}`;
        }
        if (insideRounding) return whole;
        const quot = Number(a) / Number(b);
        return `${lead}${hasMoreMulDiv ? Number(quot.toFixed(6)) : Math.floor(quot)}`;
      })
      // Упрощаем сложение/вычитание простых чисел сразу после костей: «1d4+2-1» → «1d4+1», «1d4+0» → «1d4», «1d8 + -1» → «1d8-1».
      .replace(/(\d+d\d+)\s*\+\s*-\s*(\d+)(?![\dd])/gi, '$1-$2')
      .replace(/(\d+d\d+)\s*\+\s*(\d+)\s*-\s*(\d+)(?![\dd])/gi, (_, dice: string, a: string, b: string) => {
        const diff = Number(a) - Number(b);
        return diff > 0 ? `${dice}+${diff}` : diff < 0 ? `${dice}${diff}` : dice;
      })
      .replace(/(\d+d\d+)\s*\+\s*0(?![\d.])/gi, '$1')
      // Сложение/вычитание чисел вне костей без функций вокруг (например «10+20» внутри [[/r 10+20]]).
      .replace(/(^|[^\dd.])(\d+)\s*([+-])\s*(\d+)(?![\dd.*\/])/gi, (whole, lead: string, a: string, op: string, b: string, offset: number, str: string) => {
        if (/\b(?:floor|ceil|round|max|min|ternary)\s*\(/.test(str.slice(Math.max(0, offset - 40), offset))) return whole;
        const prefix = str.slice(0, offset + lead.length).trimEnd();
        if (prefix.endsWith('-') || prefix.endsWith('+')) return whole;
        const val = op === '+' ? Number(a) + Number(b) : Number(a) - Number(b);
        return `${lead}${val}`;
      });
    if (next === current) break;
    current = next;
  }
  return current.replace(/(\d+d\d+)\s*\+\s*-\s*(\d+)/gi, '$1-$2');
}

/** Значение выражения из чисел и + − × ÷; null — там есть что-то кроме них. */
function evaluate(expression: string, exact = false): number | null {
  const text = expression.replace(/\s+/g, '');
  if (!/^-?\d+(?:\.\d+)?(?:[-+*/]-?\d+(?:\.\d+)?)*$/.test(text)) return null;
  const terms: number[] = [];
  const ops: string[] = [];
  for (const match of text.matchAll(/(-?\d+(?:\.\d+)?)([-+*/]?)/g)) {
    const value = Number(match[1]);
    const last = ops[ops.length - 1];
    if (last === '*' || last === '/') {
      const left = terms.pop()!;
      ops.pop();
      terms.push(last === '*' ? left * value : left / value);
    } else {
      terms.push(value);
    }
    if (match[2]) ops.push(match[2]);
  }
  let result = terms[0] ?? 0;
  for (let index = 1; index < terms.length; index++) result = ops[index - 1] === '-' ? result - terms[index]! : result + terms[index]!;
  if (exact) return result;
  return Number.isInteger(result) ? result : Math.floor(result);
}

/**
 * Склейка формулы усиления заклинаний:
 *  - «1d10+4» + «1d10+4» × 2 → «3d10+12»
 *  - «1d8+8» + «1d8+8» × 2 → «3d8+24»
 *  - «10» + «10» × 2 → «30»
 *  - «6d6» + «2d6» × 2 → «10d6»
 *  - «1d6» + «2» × 3 → «1d6+6»
 *  - иначе фолбэк: «6d6 + 2×(1d4)».
 */
export function addHeightenFormula(base: string, add: string, times: number): string {
  const cleanBase = base.trim();
  const cleanAdd = add.trim();
  if (times <= 0 || !cleanAdd || cleanAdd === '0') return cleanBase;
  const norm = (s: string): string => s.replace(/^\((.*)\)$/, '$1').replace(/\s+/g, '');
  const nb = norm(cleanBase);
  const na = norm(cleanAdd);

  // Вариант 1: число + число («10» + «10» × 2 → «30»).
  if (/^[+-]?\d+$/.test(nb) && /^[+-]?\d+$/.test(na)) {
    return String(Number(nb) + Number(na) * times);
  }

  // Вариант 2: XdY(+C)? и AdB(+D)?
  const diceRe = /^(\d+)d(\d+)(?:([+-]\d+))?$/i;
  const mb = diceRe.exec(nb);
  const ma = diceRe.exec(na);

  const formatDiceFlat = (count: number, faces: string, flat: number): string => {
    if (flat > 0) return `${count}d${faces}+${flat}`;
    if (flat < 0) return `${count}d${faces}${flat}`;
    return `${count}d${faces}`;
  };

  if (mb && ma && mb[2] === ma[2]) {
    const count = Number(mb[1]) + Number(ma[1]) * times;
    const flat = (mb[3] ? Number(mb[3]) : 0) + (ma[3] ? Number(ma[3]) : 0) * times;
    return formatDiceFlat(count, mb[2]!, flat);
  }

  if (mb && /^[+-]?\d+$/.test(na)) {
    const flat = (mb[3] ? Number(mb[3]) : 0) + Number(na) * times;
    return formatDiceFlat(Number(mb[1]), mb[2]!, flat);
  }

  return `${cleanBase} + ${times > 1 ? `${times}×` : ''}(${cleanAdd})`;
}

// --- Блок усиления (заклинания) и блок роста по уровню (импульсы, черты, действия) --------------

export interface HeightenRow {
  /** «(+1)», «(3-й)» — как в тексте. */
  label: string;
  /** interval — «+N за ранг/уровень», fixed — «на N ранге/уровне», other — без числа. */
  kind: 'interval' | 'fixed' | 'other';
  /** Шаг (interval) или ранг/уровень (fixed). */
  step: number;
  /** Текст строки без заголовка. */
  html: string;
}

const ROW = /<p>\s*<strong>\s*(?:Усиление|Heightened)(?![а-яёa-z])([^<]*)<\/strong>\s*(\([^)]*\))?\s*:?\s*([\s\S]*?)<\/p>/g;
const LEVEL_ROW =
  /(?:<p>|<hr\s*\/?>)\s*<strong>\s*(?:Уровень|Level)(?![а-яёa-z])\s*(\([^)]*\))\s*:?\s*<\/strong>\s*:?\s*([\s\S]*?)(?:<\/p>|(?=<p>|<hr\s*\/?>|$))/gi;

/** Делит описание: текст до усиления, строки усиления, текст после них (строки-броски вроде «Ранговый урон»). */
export function splitHeightened(html: string): { before: string; rows: HeightenRow[]; after: string } {
  const matches = [...html.matchAll(ROW)];
  if (!matches.length) return { before: html, rows: [], after: '' };
  const rows: HeightenRow[] = [];
  const start = matches[0]!.index ?? 0;
  let end = start;
  for (const match of matches) {
    const index = match.index ?? 0;
    const between = html.slice(end, index);
    if (rows.length && between.replace(/<hr\s*\/?>|\s+/g, '')) rows[rows.length - 1]!.html += between;
    const head = `${match[1] ?? ''} ${match[2] ?? ''}`;
    const interval = /\(\s*\+\s*(\d+)\s*\)/.exec(head);
    const fixed = /\(\s*(\d+)/.exec(head);
    const label = /\([^)]*\)/.exec(head)?.[0] ?? '';
    rows.push({ label, kind: interval ? 'interval' : fixed ? 'fixed' : 'other', step: Number(interval?.[1] ?? fixed?.[1] ?? 0), html: (match[3] ?? '').trim() });
    end = index + match[0].length;
  }
  const before = html.slice(0, start).replace(/(\s|<hr\s*\/?>)+$/i, '');
  const after = html.slice(end).replace(/^(\s|<hr\s*\/?>)+/i, '');
  return { before, rows, after };
}

/** Делит описание черты/импульса: текст до строк «Уровень (+2) / Уровень (3-й)», сами строки и хвост после них. */
export function splitLevelScaling(html: string): { before: string; rows: HeightenRow[]; after: string } {
  const matches = [...html.matchAll(LEVEL_ROW)];
  if (!matches.length) return { before: html, rows: [], after: '' };
  const rows: HeightenRow[] = [];
  const start = matches[0]!.index ?? 0;
  let end = start;
  for (const match of matches) {
    const index = match.index ?? 0;
    const between = html.slice(end, index);
    if (rows.length && between.replace(/<hr\s*\/?>|\s+/g, '')) rows[rows.length - 1]!.html += between;
    const label = (match[1] ?? '').trim();
    const interval = /\(\s*\+\s*(\d+)\s*\)/.exec(label);
    const fixed = /\(\s*(\d+)/.exec(label);
    rows.push({
      label,
      kind: interval ? 'interval' : fixed ? 'fixed' : 'other',
      step: Number(interval?.[1] ?? fixed?.[1] ?? 0),
      html: (match[2] ?? '').trim(),
    });
    end = index + match[0].length;
  }
  const before = html.slice(0, start).replace(/(\s|<hr\s*\/?>)+$/i, '');
  const after = html.slice(end).replace(/^(\s|<hr\s*\/?>|<\/p>)+/i, '');
  return { before, rows, after };
}

export interface HeightenState {
  rows: (HeightenRow & { active: boolean; times: number })[];
  /** Что даёт усиление на этом ранге/уровне; null — усиления нет. */
  summary: string | null;
  applied: boolean;
}

/** Какие строки усиления действуют на ранге rank (заклинание базового ранга baseRank) и что они дают. */
export function heightenState(rows: HeightenRow[], rank: number, baseRank: number): HeightenState {
  const fixedActive = rows.filter((row) => row.kind === 'fixed' && row.step <= rank).reduce((best, row) => Math.max(best, row.step), 0);
  const result = rows.map((row) => {
    if (row.kind === 'interval' && row.step > 0) {
      const times = Math.max(0, Math.floor((rank - baseRank) / row.step));
      return { ...row, active: times > 0, times };
    }
    if (row.kind === 'fixed') return { ...row, active: row.step === fixedActive && fixedActive > 0, times: row.step === fixedActive ? 1 : 0 };
    return { ...row, active: false, times: 0 };
  });
  const parts = result
    .filter((row) => row.active)
    .map((row) => {
      const head = row.kind === 'interval' ? `Усиление ${row.label}${row.times > 1 ? ` × ${row.times}` : ''}` : `Усиление ${row.label}`;
      return `${head}, ${rank} ранг: ${row.kind === 'interval' ? scaleHeightenText(row.html, row.times) : row.html}`;
    });
  return { rows: result, summary: parts.length ? parts.join(' ') : null, applied: parts.length > 0 };
}

/** Какие строки роста по уровню действуют у персонажа уровня level (черта базового уровня baseLevel). */
export function levelScalingState(rows: HeightenRow[], level: number, baseLevel: number): HeightenState {
  const effBase = Math.max(1, baseLevel);
  const result = rows.map((row) => {
    if (row.kind === 'interval' && row.step > 0) {
      const times = Math.max(0, Math.floor((level - effBase) / row.step));
      return { ...row, active: times > 0, times };
    }
    if (row.kind === 'fixed' && row.step > 0) {
      const active = row.step <= level;
      return { ...row, active, times: active ? 1 : 0 };
    }
    return { ...row, active: false, times: 0 };
  });
  const parts = result
    .filter((row) => row.active)
    .map((row) => {
      const head = row.kind === 'interval' ? `Уровень ${row.label}${row.times > 1 ? ` × ${row.times}` : ''}` : `Уровень ${row.label}`;
      return `${head} (${level} ур.): ${row.kind === 'interval' ? scaleHeightenText(row.html, row.times) : row.html}`;
    });
  return { rows: result, summary: parts.length ? parts.join(' ') : null, applied: parts.length > 0 };
}

const AMOUNT = String.raw`(\d+d\d+(?:\s*\+\s*\d+)?|\d+)`;

/**
 * «Урон увеличивается на 1d4» × 2 → «на 2d4»: числа после «на», «дополнительные», «ещё», «или» (и перед «дополнительных»),
 * а также в @Unit[Foot|5]{5 футов}. Остальной текст как есть.
 */
export function scaleHeightenText(html: string, times: number): string {
  if (times <= 1) return html;
  const scale = (amount: string): string => {
    const dice = /^(\d+)d(\d+)(?:\s*\+\s*(\d+))?$/.exec(amount.trim());
    if (dice) return `${Number(dice[1]) * times}d${dice[2]}${dice[3] ? `+${Number(dice[3]) * times}` : ''}`;
    return String(Number(amount) * times);
  };
  return html
    .replace(/@Unit\[([^|\]]+)\|(\d+)\]\{(\d+)([^}]*)\}/g, (_, unit: string, value: string, shown: string, rest: string) => `@Unit[${unit}|${Number(value) * times}]{${Number(shown) * times}${rest}}`)
    .replace(new RegExp(String.raw`(^|[\s(>])(на|дополнительн[а-яё]*|ещё|или|by|additional|an additional)(\s+)${AMOUNT}(?![\d.,]*\d)`, 'giu'), (_, lead: string, word: string, space: string, amount: string) => `${lead}${word}${space}${scale(amount)}`)
    .replace(new RegExp(String.raw`(^|[\s(>])${AMOUNT}(\s+дополнительн)`, 'giu'), (_, lead: string, amount: string, tail: string) => `${lead}${scale(amount)}${tail}`);
}

// --- Продолжительный урон из строк-бросков -------------------------------------------------------

/** Строки-броски с продолжительным уроном: «@Damage[3d4[persistent,fire]]» → { formula: '3d4', types: ['fire'] }. */
export function persistentRolls(html: string): { formula: string; types: string[]; label: string | null }[] {
  const result: { formula: string; types: string[]; label: string | null }[] = [];
  for (const match of html.matchAll(/@Damage\[((?:[^\[\]]|\[[^\[\]]*\])*)\](?:\{([^}]*)\})?/g)) {
    for (const part of (match[1] ?? '').split('|')[0]!.split(/,(?![^[]*\])/)) {
      const inner = /^(.*)\[([^\]]*)\]\s*$/.exec(part.trim());
      if (!inner) continue;
      const types = (inner[2] ?? '').split(',').map((type) => type.trim().toLowerCase());
      if (!types.includes('persistent')) continue;
      const formula = (inner[1] ?? '').trim().replace(/^\(([^()]*)\)$/, '$1');
      if (formula.includes('@')) continue;
      result.push({ formula, types: types.filter((type) => type !== 'persistent'), label: match[2] ?? null });
    }
  }
  return result;
}

/**
 * Раскрывает теги `@Localize[KEY]` (например, способности глоссария монстров: «Исцеление пустотой»,
 * «Возможность для атаки», «Раздирать», «Виброчувствительность» и т. д.).
 * До 2 проходов на случай вложенных вставок.
 */
export function expandLocalizeTags(html: string, lookup: (key: string) => string | undefined): string {
  if (!html || !html.includes('@Localize[')) return html;
  let out = html;
  for (let pass = 0; pass < 2; pass++) {
    if (!out.includes('@Localize[')) break;
    let changed = false;
    out = out.replace(/@Localize\[([^\]]+)\]/g, (_whole, rawKey: string) => {
      const key = rawKey.trim();
      const resolved = lookup(key);
      if (typeof resolved === 'string' && resolved.trim() && resolved !== key && !resolved.startsWith('PF2E.')) {
        changed = true;
        return resolved;
      }
      // Если перевода нет — показываем аккуратное имя без сырого тега.
      const tail = key.split('.').pop() ?? key;
      changed = true;
      return tail.replace(/([a-z])([A-Z])/g, '$1 $2');
    });
    if (!changed) break;
  }
  return out;
}
