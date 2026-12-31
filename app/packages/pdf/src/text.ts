/**
 * Очистка текстов из русской базы Foundry PF2e и автоматическое типографское выделение
 * (полужирный для чисел/костей/КС, курсив для состояний из базы Foundry).
 *
 * ВАЖНО: намеренно НЕ содержит старого пользовательского глоссария замен терминов —
 * используются строго названия и термины из русской базы Foundry (ОЗ, КС, Восприятие,
 * Рефлекс, Чары, ранг, Фокус, спасбросок, признаки, Напуган, Ошеломлён и т. д.).
 */
import { tokenizeInline } from '@lodge/data';

export interface FoundryTextContext {
  checks: Record<string, string>;
  damage: Record<string, string>;
  shapes: Record<string, string>;
  traits: Record<string, string>;
  conditions: string[];
  uuidNames: Record<string, string>;
}

/** Спецмаркер встроенного векторного значка действия в тексте абзаца: `[[ACT:1]]`. */
export const ACT_MARKER_PREFIX = '[[ACT:';
export const ACT_MARKER_RE = /\[\[ACT:(1|2|3|1-2|1-3|R|F)\]\]/g;

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  minus: '−',
  times: '×',
  hellip: '…',
  laquo: '«',
  raquo: '»',
};

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => HTML_ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/\u00a0/g, ' ');
}

function appendSquaresToFeet(text: string): string {
  return text.replace(/(\d+)\s+(футов|фута|фут|фт\.?)(?!\s*\(\d+\s*кл)/gi, (full, numStr: string, unit: string) => {
    const n = Number(numStr);
    if (n >= 5 && n % 5 === 0) {
      return `${numStr} ${unit} (${n / 5} кл.)`;
    }
    return full;
  });
}

function renderInlineTokens(raw: string, ctx: FoundryTextContext): string {
  const tokens = tokenizeInline(raw);
  let out = '';
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text':
        out += tok.text;
        break;
      case 'link': {
        if (tok.label) {
          out += tok.label;
        } else if (tok.uuid.includes('effects')) {
          // Ссылки на служебные эффекты без подписи убираем
        } else {
          out += ctx.uuidNames[tok.uuid] ?? '';
        }
        break;
      }
      case 'trait':
        out += tok.label ?? ctx.traits[tok.slug] ?? tok.slug;
        break;
      case 'glyph': {
        const g = tok.glyph === '1 – 3' ? '1-3' : tok.glyph;
        if (g === '1' || g === '2' || g === '3' || g === '1-2' || g === '1-3' || g === 'R' || g === 'F') {
          out += `[[ACT:${g}]]`;
        }
        break;
      }
      case 'check': {
        if (tok.label) {
          out += tok.label;
        } else {
          const checkName = ctx.checks[tok.check] ?? tok.check;
          const isSave = tok.check === 'fortitude' || tok.check === 'reflex' || tok.check === 'will';
          let res = isSave
            ? `${tok.basic ? 'простой ' : ''}спасбросок ${checkName}`
            : checkName;
          if (tok.dc !== null) res += ` КС ${tok.dc}`;
          out += res;
        }
        break;
      }
      case 'damage': {
        if (tok.label) {
          out += tok.label;
        } else {
          const rendered = tok.parts
            .map((p) => {
              const typeText = p.types
                .map((t) => ctx.damage[t] ?? t)
                .filter(Boolean)
                .join(' ');
              return typeText ? `${p.formula} ${typeText}` : p.formula;
            })
            .filter(Boolean)
            .join(' + ');
          out += rendered;
        }
        break;
      }
      case 'template': {
        if (tok.label) {
          out += tok.label;
        } else {
          const shape = ctx.shapes[tok.shape] ?? tok.shape;
          if (tok.distance !== null) {
            const sq = Math.floor(tok.distance / 5);
            out += sq > 0 && tok.distance % 5 === 0
              ? `${shape} ${tok.distance} футов (${sq} кл.)`
              : `${shape} ${tok.distance} футов`;
          } else {
            out += shape;
          }
        }
        break;
      }
      case 'roll':
        out += tok.label ?? tok.formula;
        break;
      case 'localize':
        out += tok.key;
        break;
    }
  }
  return out;
}

/**
 * Преобразует сырой HTML описания из русской базы Foundry PF2e в чистый массив абзацев
 * для карточек справочника (сохраняет только <b>, <i>, маркеры [[ACT:...]] и разделитель '---').
 */
export function cleanFoundryDescription(rawHtml: string, ctx: FoundryTextContext): string[] {
  if (!rawHtml || !rawHtml.trim()) return [];

  let t = rawHtml;
  // Убираем скрытые заметки Ведущего, если вдруг попали в текст
  t = t.replace(/<section[^>]*class="[^"]*secret[^"]*"[^>]*>[\s\S]*?<\/section>/gi, '');
  // Убираем служебные кнопки-макросы бросков Foundry в конце заклинаний («Ранговый продолжительный урон»)
  t = t.replace(/<p[^>]*>\s*@(?:Damage|Check|Roll)\[[^\]]+\]\{(?:Ранговый|Heightened)[^}]*\}\s*<\/p>/gi, '');
  // Заменяем встраиваемые глифы действий в HTML-классах (<span class="action-glyph">1</span>)
  t = t.replace(/<span[^>]*class="[^"]*(?:action-glyph|pf2-icon)[^"]*"[^>]*>\s*([123RF]|1-2|1-3)\s*<\/span>/gi, (_, g: string) => `[[ACT:${g.toUpperCase()}]]`);

  // Разбираем все Foundry-теги (@UUID, @Check, @Damage, @Template, @Glyph, [[/r ...]])
  t = renderInlineTokens(t, ctx);

  // Преобразуем HTML-структуру в абзацы
  t = t.replace(/<hr\s*\/?>/gi, '\n---\n');
  t = t.replace(/<li[^>]*>/gi, '\n• ');
  t = t.replace(/<\/(p|li|h\d|tr|div|blockquote)>/gi, '\n');
  t = t.replace(/<br\s*\/?>/gi, '\n');
  t = t.replace(/<\/t[dh]>/gi, ' · ');
  t = t.replace(/<(strong|b)\b[^>]*>/gi, '<b>');
  t = t.replace(/<\/(strong|b)>/gi, '</b>');
  t = t.replace(/<(em|i)\b[^>]*>/gi, '<i>');
  t = t.replace(/<\/(em|i)>/gi, '</i>');
  // Удаляем все остальные HTML-теги
  t = t.replace(/<(?!\/?[bi]>)[^>]+>/g, '');

  t = decodeHtmlEntities(t);
  t = t.replace(/"([^"<>\n]+)"/g, '«$1»');
  t = t.replace(/[ \t]+/g, ' ');
  t = appendSquaresToFeet(t);

  const out: string[] = [];
  for (const rawLine of t.split('\n')) {
    const ln = rawLine
      .replace(/\s+·\s*$/, '')
      .replace(/^\s*·\s+/, '')
      .trim();
    if (!ln) continue;
    // Пропускаем осиротевшие подписи кнопок бросков без формул и пояснений
    if (/^Ранговый\s+[^:.\d]+$/i.test(ln.replace(/<\/?[bi]>/g, '').trim())) continue;
    if (ln === '---' && (out.length === 0 || out[out.length - 1] === '---')) continue;
    out.push(ln);
  }
  while (out.length > 0 && out[out.length - 1] === '---') {
    out.pop();
  }
  return out;
}

/** Базовые словоформы состояний из русской базы Foundry (без старого глоссария). */
const CONDITION_STEMS_EXTRA: readonly string[] = [
  'застигнут врасплох',
  'застигнута врасплох',
  'застигнуты врасплох',
  'застигнутым врасплох',
  'застигнутой врасплох',
  'напуган',
  'напугана',
  'напуганы',
  'напуганный',
  'ошеломлён',
  'ошеломлена',
  'ошеломлены',
  'ошеломлен',
  'ослаблен',
  'ослаблена',
  'ослаблены',
  'неуклюжесть',
  'неуклюж',
  'неуклюжа',
  'неуклюжи',
  'тошнота',
  'тошноту',
  'тошноты',
  'тошнотой',
  'замедлен',
  'замедлена',
  'замедлены',
  'ускорен',
  'ускорена',
  'ускорены',
  'одурманен',
  'одурманена',
  'одурманены',
  'оглушён',
  'оглушена',
  'глухота',
  'глухоту',
  'ослеплён',
  'ослеплена',
  'слепота',
  'слепоту',
  'ничком',
  'сбит с ног',
  'сбита с ног',
  'сбиты с ног',
  'схвачен',
  'схвачена',
  'схвачены',
  'сдерживаем',
  'сдерживаема',
  'обездвижен',
  'обездвижена',
  'парализован',
  'парализована',
  'окаменение',
  'окаменел',
  'утомление',
  'утомлён',
  'утомлена',
  'истощён',
  'истощена',
  'обречён',
  'обречена',
  'при смерти',
  'без сознания',
  'ранен',
  'ранена',
  'заворожён',
  'заворожена',
  'замешательство',
  'в замешательстве',
  'невидимый',
  'невидима',
  'невидим',
  'скрыт',
  'скрыта',
  'спрятан',
  'спрятана',
  'необнаружен',
  'незамечен',
  'перегружен',
  'перегружена',
  'сломан',
  'сломана',
  'бегство',
  'под контролем',
];

const RX_NUMBER_HIGHLIGHT =
  /(?<![\p{L}\p{N}_#])(\d+d\d+(?:\s?[+−-]\s?\d+(?!d))?|[+−]\d+(?:\s?\[[+−]\d+\/[+−]\d+\])?|КС \d+|×\d+)(?![\p{L}\p{N}_])/gu;

export interface EmphasisEngine {
  apply(html: string): string;
}

export function createEmphasisEngine(foundryConditions: string[]): EmphasisEngine {
  const words = new Set<string>(CONDITION_STEMS_EXTRA);
  for (const c of foundryConditions) {
    const norm = c.trim().toLowerCase();
    if (norm.length >= 4 && norm !== 'продолжительный урон') words.add(norm);
  }
  // Длинные словосочетания первыми, чтобы «застигнут врасплох» матчился целиком
  const sorted = [...words].sort((a, b) => b.length - a.length);
  const escaped = sorted.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const condRx = escaped.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(${escaped.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    : null;

  return {
    apply(html: string): string {
      if (!html) return '';
      const parts = html.split(/(<[^>]+>|\[\[ACT:[^\]]+\]\])/g);
      let insideBold = 0;
      let insideItalic = 0;
      return parts
        .map((part) => {
          if (part.startsWith('<')) {
            const lower = part.toLowerCase();
            if (lower === '<b>') insideBold++;
            else if (lower === '</b>') insideBold = Math.max(0, insideBold - 1);
            else if (lower === '<i>') insideItalic++;
            else if (lower === '</i>') insideItalic = Math.max(0, insideItalic - 1);
            return part;
          }
          if (part.startsWith(ACT_MARKER_PREFIX)) return part;
          let p = part;
          if (insideBold === 0) {
            p = p.replace(RX_NUMBER_HIGHLIGHT, '<b>$1</b>');
          }
          if (insideItalic === 0 && condRx) {
            p = p.replace(condRx, '<i>$1</i>');
          }
          return p;
        })
        .join('');
    },
  };
}

/** Очищает короткую строку текста и добавляет клетки к футам. */
export function formatDistanceFeet(raw: string): string {
  return appendSquaresToFeet(raw.trim());
}

/** Знак числа в русской типографике: 5 → «+5», -1 → «−1». */
export function signedPdf(n: number): string {
  return n < 0 ? `−${Math.abs(n)}` : `+${n}`;
}

/** Безопасное имя PDF-файла кириллицей: «Герой_магус_3_пример». */
export function makePdfFileName(name: string, className: string | null, level: number, style: 'novichki' | 'smeshariki'): string {
  const cleanPart = (s: string) =>
    s
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .replace(/\s+/g, '_');
  const styleRu = style === 'novichki' ? 'новички' : 'смешарики';
  const parts = [cleanPart(name) || 'Персонаж'];
  if (className) parts.push(cleanPart(className.toLowerCase()));
  parts.push(String(Math.max(1, Math.trunc(level || 1))));
  parts.push(styleRu);
  return parts.filter(Boolean).join('_');
}
