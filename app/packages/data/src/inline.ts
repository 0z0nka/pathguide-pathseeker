/**
 * Вставки в текстах PF2e: @UUID[...]{подпись}, @Check[...], @Damage[...], @Template[...], @Trait[...], [[/r ...]],
 * а также добавленные переводом pf2e-ru: @Glyph[Action 2] (значок действий), @Condition[...], @Unit[...], @Counteract[...].
 * Здесь текст режется на куски; что с каждым куском делать (ссылка, подпись, значок) — решает экран.
 */

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'link'; uuid: string; label: string | null }
  | { type: 'check'; check: string; dc: number | null; basic: boolean; defense?: string | null; label: string | null }
  | { type: 'damage'; parts: { formula: string; types: string[] }[]; label: string | null }
  | { type: 'template'; shape: string; distance: number | null; width?: number | null; label: string | null }
  | { type: 'action'; action: string; variant: string | null; dc: number | null; statistic: string | null; label: string | null }
  | { type: 'trait'; slug: string; label: string | null }
  /** Значок действий: '1', '2', '3', 'R' (реакция), 'F' (свободное), '1 – 3'. */
  | { type: 'glyph'; glyph: string }
  | { type: 'counteract'; statistic: string | null; fixedMod: number | null; rankSpec: string | null; label: string | null }
  | { type: 'roll'; formula: string; flavor: string | null; label: string | null }
  | { type: 'localize'; key: string };

/** Содержимое скобок может само содержать скобки: @Damage[6d6[fire]] — один уровень вложенности. */
const INNER = String.raw`((?:[^\[\]]|\[[^\[\]]*\])*)`;
const PATTERN = new RegExp(
  String.raw`@([A-Z][A-Za-z]*)\[${INNER}\](?:\{([^}]*)\})?|\[\[\/(\w+)\s+${INNER}\]\](?:\{([^}]*)\})?`,
  'g',
);

export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let last = 0;
  for (const match of text.matchAll(PATTERN)) {
    const start = match.index ?? 0;
    if (start > last) tokens.push({ type: 'text', text: text.slice(last, start) });
    last = start + match[0].length;
    const token = match[1] ? atToken(match[1], match[2] ?? '', match[3] ?? null) : rollToken(match[4] ?? '', match[5] ?? '', match[6] ?? null);
    if (token) tokens.push(token);
  }
  if (last < text.length) tokens.push({ type: 'text', text: text.slice(last) });
  return tokens;
}

function atToken(kind: string, body: string, label: string | null): InlineToken | null {
  switch (kind) {
    case 'UUID':
      return { type: 'link', uuid: body.trim(), label };
    case 'Trait':
      return { type: 'trait', slug: body.trim().toLowerCase(), label };
    case 'Condition':
      // Состояние — это запись библиотеки: делаем ссылкой.
      return { type: 'link', uuid: conditionUuid(body), label };
    case 'Embed': {
      // «Вставить сюда другую запись»: показываем ссылкой на неё.
      const uuid = body.trim().split(/\s+/)[0] ?? '';
      return uuid.startsWith('Compendium.') ? { type: 'link', uuid, label } : label ? { type: 'text', text: label } : null;
    }
    case 'Glyph': {
      const glyph = GLYPHS[body.trim().toLowerCase()];
      if (!glyph) return label ? { type: 'text', text: label } : null;
      return glyph;
    }
    case 'Counteract': {
      const params = parseParams(body);
      const rawStat = (params.get('') ?? '').trim().toLowerCase();
      const rawMod = (params.get('mod') ?? '').trim().toLowerCase();
      let statistic: string | null = rawStat || null;
      let fixedMod: number | null = null;
      if (rawMod) {
        if (/^-?\d+$/.test(rawMod)) fixedMod = Number(rawMod);
        else if (!statistic) statistic = rawMod;
      }
      const rankSpec = (params.get('rank') ?? '').trim() || null;
      return { type: 'counteract', statistic, fixedMod, rankSpec, label };
    }
    case 'Localize':
      return { type: 'localize', key: body.trim() };
    case 'Check': {
      const params = parseParams(body);
      const rawDc = (params.get('dc') ?? '').trim();
      const dc = rawDc !== '' ? Number(rawDc) : NaN;
      const defense = (params.get('defense') ?? '').trim().toLowerCase() || null;
      return {
        type: 'check',
        check: (params.get('type') ?? params.get('') ?? '').toLowerCase(),
        dc: Number.isFinite(dc) && dc > 0 ? dc : null,
        basic: params.has('basic') && params.get('basic') !== 'false',
        ...(defense ? { defense } : {}),
        label,
      };
    }
    case 'Template': {
      const params = parseParams(body);
      const rawDistance = (params.get('distance') ?? '').trim();
      const distance = rawDistance !== '' ? Number(rawDistance) : NaN;
      const rawWidth = (params.get('width') ?? '').trim();
      const width = rawWidth !== '' ? Number(rawWidth) : NaN;
      return {
        type: 'template',
        shape: (params.get('type') ?? params.get('') ?? '').toLowerCase(),
        distance: Number.isFinite(distance) && distance > 0 ? distance : null,
        ...(Number.isFinite(width) && width > 0 ? { width } : {}),
        label,
      };
    }
    case 'Damage':
      // После формул через «|» идут служебные пометки (options:fall-damage) — в показ они не нужны.
      return { type: 'damage', parts: splitTopLevel(body.split('|')[0] ?? '').map(damagePart), label };
    default:
      return label ? { type: 'text', text: label } : null; // @Unit и прочее незнакомое: показываем только подпись
  }
}

const GLYPHS: Record<string, InlineToken> = {
  'action 1': { type: 'glyph', glyph: '1' },
  '1': { type: 'glyph', glyph: '1' },
  'action 2': { type: 'glyph', glyph: '2' },
  '2': { type: 'glyph', glyph: '2' },
  'action 3': { type: 'glyph', glyph: '3' },
  '3': { type: 'glyph', glyph: '3' },
  reaction: { type: 'glyph', glyph: 'R' },
  free: { type: 'glyph', glyph: 'F' },
  'action 1-3': { type: 'glyph', glyph: '1 – 3' },
};

/** Ссылка на состояние по его английскому названию: @Condition[Blinded]. */
export function conditionUuid(name: string): string {
  return `Compendium.pf2e.conditionitems.Item.${name.trim().split('|')[0]!.trim()}`;
}

function rollToken(command: string, body: string, label: string | null): InlineToken {
  const [formula = '', flavor] = body.split('#');
  if (command === 'act') {
    const parts = formula.trim().split(/\s+/).filter(Boolean);
    const action = (parts[0] ?? '').toLowerCase();
    if (!action) return { type: 'text', text: label ?? '' };
    let variant: string | null = null;
    let dc: number | null = null;
    let statistic: string | null = null;
    for (const part of parts.slice(1)) {
      const eq = part.indexOf('=');
      const colon = part.indexOf(':');
      const sep = eq >= 0 ? eq : colon;
      if (sep <= 0) continue;
      const key = part.slice(0, sep).trim().toLowerCase();
      const val = part.slice(sep + 1).trim();
      if (!val) continue;
      if (key === 'variant') variant = val.toLowerCase();
      else if (key === 'dc') {
        const parsed = Number(val);
        if (Number.isFinite(parsed) && parsed > 0) dc = Math.trunc(parsed);
      } else if (key === 'statistic' || key === 'stat') {
        statistic = val.toLowerCase();
      }
    }
    return { type: 'action', action, variant, dc, statistic, label };
  }
  return { type: 'roll', formula: cleanFormula(formula), flavor: flavor?.trim() || null, label };
}

/** «reflex|dc:20|basic» → { '': 'reflex', dc: '20', basic: '' }. */
function parseParams(body: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const part of body.split('|')) {
    const colon = part.indexOf(':');
    if (colon < 0) {
      const flag = part.trim();
      // Первое слово без двоеточия — вид проверки или форма области, остальные — признаки («basic»).
      if (!params.has('') && flag !== 'basic') params.set('', flag);
      else params.set(flag, '');
    } else {
      params.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }
  return params;
}

/** Делит по запятым, не заходя в скобки: «2d6[fire],1d4[persistent,bleed]» → две части. */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of body) {
    if (char === '[' || char === '(') depth++;
    if (char === ']' || char === ')') depth--;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function damagePart(part: string): { formula: string; types: string[] } {
  const match = /^(.*)\[([^\]]*)\]\s*$/.exec(part.trim());
  if (!match) return { formula: cleanFormula(part), types: [] };
  return {
    formula: cleanFormula(match[1] ?? ''),
    types: (match[2] ?? '')
      .split(',')
      .map((type) => type.trim().toLowerCase())
      .filter((type) => Boolean(type) && !type.startsWith('@')),
  };
}

/** Формулы с подстановками (@item.level) показываем по-человечески. */
function cleanFormula(formula: string): string {
  let out = formula
    .trim()
    .replace(/\(?@(?:item|actor)\.(?:level|rank)\)?/g, 'ур.')
    .replace(/@[\w.]+/g, '…')
    .trim();
  for (let i = 0; i < 4; i++) {
    const next = out
      .replace(/^\{(.*)\}$/, '$1')
      .replace(/^\(([^()]*)\)$/, '$1')
      .trim();
    if (next === out) break;
    out = next;
  }
  return out;
}
