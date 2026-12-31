/**
 * Показ текстов из данных PF2e. Текст приходит как HTML со вставками (@UUID[...], @Check[...], [[/r ...]]).
 * Здесь он очищается — остаются только безобидные теги, никаких скриптов, картинок и обработчиков —
 * а вставки превращаются в ссылки и подписи.
 */
import { tokenizeInline, type InlineToken, type ParsedAffliction } from '@lodge/data';

export interface RichLabels {
  /** Виды проверок: спасброски, навыки, восприятие. */
  checks: Record<string, string>;
  damage: Record<string, string>;
  shapes: Record<string, string>;
  traits: Record<string, { label: string; description: string | null }>;
}

export interface RichContext {
  /** Ссылки: как записана в тексте → куда ведёт. null — такой записи в библиотеке нет. */
  links: Record<string, { uuid: string; name: string; kind?: string } | null>;
  labels: RichLabels;
  /**
   * Текст открыт из листа актёра: проверки в нём можно бросить, а эффекты по ссылкам — повесить.
   * Нет обработчика — проверки и ссылки просто подписи.
   */
  actions?: {
    check?: (check: { check: string; dc: number | null; basic: boolean; defense?: string | null; label: string; actionId?: string }) => void;
    damage?: (damage: { formula: string; types: string[]; label: string }) => void;
    plainRoll?: (roll: { formula: string; label: string }) => void;
    template?: (template: { shape: string; distance: number | null; width: number | null; label: string }) => void;
    basicAction?: (action: { action: string; variant: string | null; dc: number | null; statistic: string | null; label: string }) => void;
    effect?: (uuid: string, name: string, kind: 'effect' | 'condition') => void;
    actionEffect?: (itemId: string | null, uuid: string | null, name: string) => void;
    counteract?: (spec: { statistic: string | null; fixedMod: number | null; rankSpec: string | null; label: string }) => void;
    persistent?: (formula: string, damageType: string) => void;
    affliction?: (affliction: ParsedAffliction) => void;
    cloneCustomEffect?: () => void;
  };
}

/** Теги, которые переносятся в показ как есть (без атрибутов, кроме перечисленных ниже). */
const ALLOWED = new Set([
  'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'details', 'summary', 'blockquote', 'section', 'article', 'header', 'footer', 'aside', 'code', 'pre', 'sup', 'sub', 'small',
]);
/** Теги, которые выбрасываются вместе с содержимым. Остальные неизвестные теги заменяются своим содержимым. */
const DROPPED = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'img', 'svg', 'video', 'audio', 'form', 'input', 'button', 'select', 'textarea', 'template', 'noscript']);
const ALLOWED_CLASSES = new Set(['action-glyph', 'pf2-icon', 'secret', 'traits']);

export function renderRich(html: string, context: RichContext): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const fragment = document.createDocumentFragment();
  copyChildren(parsed.body, fragment, context);
  return fragment;
}

function copyChildren(from: Node, to: Node, context: RichContext): void {
  for (const node of Array.from(from.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      appendTokens(to, tokenizeInline(node.textContent ?? ''), context);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      const tag = element.tagName.toLowerCase();
      if (DROPPED.has(tag)) continue;
      if (!ALLOWED.has(tag)) {
        copyChildren(element, to, context);
        continue;
      }
      const copy = document.createElement(tag);
      const classes = Array.from(element.classList).filter((name) => ALLOWED_CLASSES.has(name));
      if (classes.length) copy.className = classes.join(' ');
      for (const name of ['colspan', 'rowspan']) {
        const value = element.getAttribute(name);
        if (value && /^\d{1,2}$/.test(value)) copy.setAttribute(name, value);
      }
      if (tag === 'details' && element.hasAttribute('open')) copy.setAttribute('open', '');
      copyChildren(element, copy, context);
      to.appendChild(copy);
    }
  }
}

function appendTokens(to: Node, tokens: InlineToken[], context: RichContext): void {
  const { labels } = context;
  const span = (className: string, text: string, title?: string | null): void => {
    const element = document.createElement('span');
    element.className = className;
    element.textContent = text;
    if (title) element.title = title;
    to.appendChild(element);
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const prevToken = i > 0 ? tokens[i - 1] : undefined;
    const prevText = prevToken?.type === 'text' ? prevToken.text : '';
    const nextToken = tokens[i + 1];
    const nextText = nextToken?.type === 'text' ? nextToken.text : '';
    switch (token.type) {
      case 'text':
        appendTextWithDice(to, token.text, context);
        break;
      case 'link': {
        const target = context.links[token.uuid];
        const label = token.label ?? target?.name ?? fallbackName(token.uuid);
        if (target) {
          const link = document.createElement('a');
          link.className = 'doc-link';
          link.dataset['uuid'] = token.uuid;
          link.textContent = label;
          link.setAttribute('role', 'link');
          link.tabIndex = 0;
          to.appendChild(link);
          if (context.actions?.counteract && target.uuid.includes('E4Q7EiSG18sIvFwg')) {
            const btn = document.createElement('span');
            btn.className = 'apply-effect';
            btn.dataset['counteractStat'] = '';
            btn.dataset['counteractMod'] = '';
            btn.dataset['counteractRank'] = '';
            btn.dataset['counteractLabel'] = label;
            btn.textContent = '⚔';
            btn.title = 'Совершить проверку Противодействия';
            btn.setAttribute('aria-label', `Противодействие: ${label}`);
            btn.setAttribute('role', 'button');
            btn.tabIndex = 0;
            to.appendChild(btn);
          } else if (context.actions?.effect && (target.kind === 'effect' || target.kind === 'condition')) {
            const apply = document.createElement('span');
            apply.className = 'apply-effect';
            apply.dataset['effect'] = target.uuid;
            apply.dataset['name'] = label;
            apply.dataset['kind'] = target.kind;
            apply.textContent = '◎';
            apply.title = 'Повесить этот эффект на цель (или на себя, если цель не выбрана)';
            apply.setAttribute('aria-label', `Повесить: ${label}`);
            apply.setAttribute('role', 'button');
            apply.tabIndex = 0;
            to.appendChild(apply);
          }
        } else {
          span('doc-link missing', label, 'Этой записи нет в библиотеке');
        }
        break;
      }
      case 'check': {
        const name = token.label ?? labels.checks[token.check] ?? humanize(token.check);
        const text = `${token.basic ? 'простой спасбросок ' : ''}${name}${token.dc === null ? '' : ` КС ${token.dc}`}`;
        if (context.actions?.check && token.check) {
          const button = document.createElement('span');
          button.className = 'inline-check active';
          button.dataset['check'] = token.check;
          button.dataset['dc'] = token.dc === null ? '' : String(token.dc);
          button.dataset['basic'] = token.basic ? '1' : '';
          if (token.defense) button.dataset['defense'] = token.defense;
          button.dataset['label'] = name;
          button.textContent = text;
          button.title = ['fortitude', 'reflex', 'will'].includes(token.check) ? 'Нажми: спасбросок для выбранных целей' : 'Нажми, чтобы бросить';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-check', text);
        }
        break;
      }
      case 'damage': {
        // Сама формула («3d4 продолжительный огонь»), подпись из данных — мелко рядом.
        const formula = token.parts
          .map((part) => `${part.formula} ${part.types.map((type) => labels.damage[type] ?? labels.traits[type]?.label.toLowerCase() ?? type).join(' ')}`.trim())
          .join(' плюс ');
        const rollParts = token.parts.filter((part) => !part.types.includes('persistent'));
        const allPersistent = token.parts.length > 0 && rollParts.length === 0;
        const firstPersistentPart = allPersistent ? token.parts[0] : null;
        const firstPersistentType = firstPersistentPart?.types.find((t) => t !== 'persistent' && t !== 'splash' && t !== 'precision') ?? null;
        const firstPersistentClean = firstPersistentPart ? sanitizeDiceExpr(firstPersistentPart.formula) : '';
        const expr = (rollParts.length ? rollParts : token.parts)
          .map((part) => {
            const clean = sanitizeDiceExpr(part.formula);
            const types = part.types.filter((t) => t !== 'persistent' && !t.startsWith('@'));
            return types.length && clean && !clean.includes('[') ? `${clean}[${types.join(',')}]` : clean;
          })
          .filter(Boolean)
          .join(' + ');
        const rollable = /\d/.test(expr) && !/[А-Яа-яЁё]|floor|ceil|max|min|ternary/i.test(expr);
        if (allPersistent && context.actions?.persistent && firstPersistentType && /^[0-9d+\- ]+$/i.test(firstPersistentClean)) {
          const persParts = token.parts
            .map((part) => {
              const pType = part.types.find((t) => t !== 'persistent' && t !== 'splash' && t !== 'precision') ?? null;
              const pClean = sanitizeDiceExpr(part.formula);
              if (!pType || !/^[0-9d+\- ]+$/i.test(pClean)) return null;
              const pLabel = labels.damage[pType] ?? labels.traits[pType]?.label.toLowerCase() ?? pType;
              return { formula: pClean, type: pType, label: `${part.formula} ${pLabel}`.trim() };
            })
            .filter((x): x is { formula: string; type: string; label: string } => x !== null);
          if (persParts.length > 1) {
            persParts.forEach((pp, idx) => {
              if (idx > 0) to.appendChild(document.createTextNode(' плюс '));
              const btn = document.createElement('span');
              btn.className = 'inline-damage active';
              btn.dataset['persistentFormula'] = pp.formula;
              btn.dataset['persistentType'] = pp.type;
              btn.textContent = pp.label;
              btn.title = `Нажми, чтобы повесить продолжительный урон (${pp.label}) на цель`;
              btn.setAttribute('role', 'button');
              btn.tabIndex = 0;
              to.appendChild(btn);
            });
          } else {
            const typeLabel = labels.damage[firstPersistentType] ?? labels.traits[firstPersistentType]?.label.toLowerCase() ?? firstPersistentType;
            const button = document.createElement('span');
            button.className = 'inline-damage active';
            button.dataset['persistentFormula'] = firstPersistentClean;
            button.dataset['persistentType'] = firstPersistentType;
            button.textContent = formula || token.label || '';
            button.title = `Нажми, чтобы повесить продолжительный урон (${firstPersistentClean} ${typeLabel}) на цель`;
            button.setAttribute('role', 'button');
            button.tabIndex = 0;
            to.appendChild(button);
          }
        } else if (context.actions?.damage && expr && rollable) {
          const button = document.createElement('span');
          button.className = 'inline-damage active';
          button.dataset['damageFormula'] = expr;
          button.dataset['damageTypes'] = (rollParts[0] ?? token.parts[0])?.types.filter((t) => t !== 'persistent').join(',') ?? '';
          button.dataset['damageLabel'] = formula || token.label || expr;
          button.textContent = formula || token.label || '';
          button.title = 'Нажми, чтобы бросить урон';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-damage', formula || token.label || '');
        }
        if (token.label && formula) {
          to.appendChild(document.createTextNode(' '));
          span('inline-label', token.label);
        }
        if (context.actions?.persistent && !allPersistent) {
          for (const part of token.parts) {
            if (!part.types.includes('persistent') && !part.types.includes('bleed')) continue;
            const damageType = part.types.find((type) => type !== 'persistent' && type !== 'splash' && type !== 'precision');
            const clean = sanitizeDiceExpr(part.formula);
            if (!damageType || !/^[0-9d+\- ]+$/i.test(clean)) continue;
            const typeLabel = labels.damage[damageType] ?? labels.traits[damageType]?.label.toLowerCase() ?? damageType;
            const apply = document.createElement('span');
            apply.className = 'apply-effect';
            apply.dataset['persistentFormula'] = clean;
            apply.dataset['persistentType'] = damageType;
            apply.textContent = '◎';
            apply.title = `Повесить продолжительный урон (${clean} ${typeLabel}) на цель (или на себя, если цель не выбрана)`;
            apply.setAttribute('aria-label', `Повесить продолжительный урон: ${clean} ${typeLabel}`);
            apply.setAttribute('role', 'button');
            apply.tabIndex = 0;
            to.appendChild(apply);
          }
        }
        break;
      }
      case 'template': {
        const text =
          token.label ?? `${labels.shapes[token.shape] ?? token.shape}${token.distance === null ? '' : ` ${token.distance} фт`}`;
        if (context.actions?.template && token.shape && token.distance) {
          const button = document.createElement('span');
          button.className = 'inline-template active';
          button.dataset['templateShape'] = token.shape;
          button.dataset['templateDistance'] = String(token.distance);
          button.dataset['templateWidth'] = token.width ? String(token.width) : '';
          button.dataset['templateLabel'] = text;
          button.textContent = `⌖ ${text}`;
          button.title = 'Нажми, чтобы разместить область на карте';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-template', text);
        }
        break;
      }
      case 'action': {
        const label = token.label ?? ACTION_LABEL_RU[token.action] ?? humanize(token.action);
        const text = `${label}${token.dc ? ` (КС ${token.dc})` : ''}`;
        if (context.actions?.basicAction && token.action) {
          const button = document.createElement('span');
          button.className = 'inline-check active';
          button.dataset['basicAction'] = token.action;
          button.dataset['actionVariant'] = token.variant ?? '';
          button.dataset['actionDc'] = token.dc !== null ? String(token.dc) : '';
          button.dataset['actionStat'] = token.statistic ?? '';
          button.dataset['actionLabel'] = label;
          button.textContent = `▶ ${text}`;
          button.title = 'Нажми, чтобы выполнить действие';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-check', text);
        }
        break;
      }
      case 'trait': {
        const trait = labels.traits[token.slug];
        const label = token.label ?? trait?.label ?? humanize(token.slug);
        const tip = trait?.description ? stripTags(trait.description) : label;
        span('inline-trait', label, tip);
        break;
      }
      case 'glyph':
        span('action-glyph', token.glyph);
        break;
      case 'counteract': {
        const label = token.label ?? 'Противодействовать';
        if (context.actions?.counteract) {
          const button = document.createElement('span');
          button.className = 'inline-check active';
          button.dataset['counteractStat'] = token.statistic ?? '';
          button.dataset['counteractMod'] = token.fixedMod !== null ? String(token.fixedMod) : '';
          button.dataset['counteractRank'] = token.rankSpec ?? '';
          button.dataset['counteractLabel'] = label;
          button.textContent = `⚔ ${label}`;
          button.title = 'Нажми: проверка Противодействия';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-check', label);
        }
        break;
      }
      case 'roll': {
        const rollFormula = sanitizeDiceExpr(token.formula);
        const text = token.label ?? `${token.formula}${token.flavor ? ` (${token.flavor})` : ''}`;
        const isD20Check = /^1?d20(?:\s*[+\-]|$)/i.test(rollFormula) || /\b(?:counteract|flat|check|проверк|чистая)\b/i.test(token.flavor ?? '');
        const hasDice = /\d+\s*d\s*\d+/i.test(rollFormula);
        const beforeSnippet = prevText.slice(-48);
        const afterSnippet = `${token.flavor ?? ''} ${token.label ?? ''} ${nextText.slice(0, 48)}`;
        const { kind, types } = classifyInlineRoll(beforeSnippet, afterSnippet, `${beforeSnippet} ${afterSnippet}`);
        if (hasDice && !isD20Check && kind === 'plain' && context.actions?.plainRoll) {
          const button = document.createElement('span');
          button.className = 'inline-roll active';
          button.dataset['plainRollFormula'] = rollFormula;
          button.dataset['plainRollLabel'] = text;
          button.textContent = `🎲 ${text}`;
          button.title = 'Нажми, чтобы бросить кубики';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else if (context.actions?.damage && hasDice && !isD20Check && kind !== 'plain') {
          const button = document.createElement('span');
          button.className = kind === 'healing' ? 'inline-damage active heal' : 'inline-damage active';
          button.dataset['damageFormula'] = types.length && !rollFormula.includes('[') ? `${rollFormula}[${types.join(',')}]` : rollFormula;
          button.dataset['damageTypes'] = types.join(',');
          button.dataset['damageLabel'] = text;
          button.textContent = text;
          button.title = kind === 'healing' ? 'Нажми, чтобы бросить лечение' : 'Нажми, чтобы бросить урон';
          button.setAttribute('role', 'button');
          button.tabIndex = 0;
          to.appendChild(button);
        } else {
          span('inline-roll', text);
        }
        break;
      }
      case 'localize':
        break;
    }
  }
}

/** Обычная формула кубиков в тексте (2d4, 3d4, 5d4, 1d8+2, 2к6). */
const PLAIN_DICE_RE = /(?<![A-Za-zА-Яа-яЁё0-9_@])(\d{1,3}\s*[dдкDДК]\s*\d{1,3}(?:\s*[+\-−]\s*\d{1,3})*)(?![A-Za-zА-Яа-яЁё0-9_])/g;

const W_START = '(?<![A-Za-zА-Яа-яЁё0-9_])';
const W_END = '(?![A-Za-zА-Яа-яЁё0-9_])';
const W_TAIL = '[A-Za-zА-Яа-яЁё]*';
const DAMAGE_TYPE_WORDS: [RegExp, string][] = [
  [new RegExp(`${W_START}(?:огон${W_TAIL}|огн[яеёюь]${W_TAIL}|fire)${W_END}`, 'i'), 'fire'],
  [new RegExp(`${W_START}(?:холод${W_TAIL}|cold)${W_END}`, 'i'), 'cold'],
  [new RegExp(`${W_START}(?:кислот${W_TAIL}|acid)${W_END}`, 'i'), 'acid'],
  [new RegExp(`${W_START}(?:электр${W_TAIL}|electricity)${W_END}`, 'i'), 'electricity'],
  [new RegExp(`${W_START}(?:звук${W_TAIL}|звуков${W_TAIL}|sonic)${W_END}`, 'i'), 'sonic'],
  [new RegExp(`${W_START}(?:яд${W_TAIL}|poison)${W_END}`, 'i'), 'poison'],
  [new RegExp(`${W_START}(?:кровотеч${W_TAIL}|bleed)${W_END}`, 'i'), 'bleed'],
  [new RegExp(`${W_START}(?:колющ${W_TAIL}|piercing)${W_END}`, 'i'), 'piercing'],
  [new RegExp(`${W_START}(?:рубящ${W_TAIL}|slashing)${W_END}`, 'i'), 'slashing'],
  [new RegExp(`${W_START}(?:дробящ${W_TAIL}|bludgeoning)${W_END}`, 'i'), 'bludgeoning'],
  [new RegExp(`${W_START}(?:ментальн${W_TAIL}|психич${W_TAIL}|mental)${W_END}`, 'i'), 'mental'],
  [new RegExp(`${W_START}(?:дух${W_TAIL}|духовн${W_TAIL}|spirit)${W_END}`, 'i'), 'spirit'],
  [new RegExp(`${W_START}(?:пустот${W_TAIL}|некрот${W_TAIL}|void|negative)${W_END}`, 'i'), 'void'],
  [new RegExp(`${W_START}(?:витальн${W_TAIL}|жизнен${W_TAIL}|живительн${W_TAIL}|vitality|positive)${W_END}`, 'i'), 'vitality'],
  [new RegExp(`${W_START}(?:силов${W_TAIL}|силы|force)${W_END}`, 'i'), 'force'],
  [new RegExp(`${W_START}(?:точн${W_TAIL}|precision)${W_END}`, 'i'), 'precision'],
  [new RegExp(`${W_START}(?:брызг${W_TAIL}|splash)${W_END}`, 'i'), 'splash'],
];

function sanitizeDiceExpr(raw: string): string {
  return raw
    .replace(/[дкДДК]/g, 'd')
    .replace(/−/g, '-')
    .replace(/\(?\s*(?:ур\.|…|@(?:item|actor)\.(?:level|rank))\s*\)?/gi, '1')
    .replace(/\s+/g, '')
    .trim();
}

function detectDamageTypes(text: string): string[] {
  const snippet = text.slice(0, 48);
  const found: string[] = [];
  for (const [re, slug] of DAMAGE_TYPE_WORDS) {
    if (re.test(snippet) && !found.includes(slug)) found.push(slug);
  }
  return found;
}

const ACTION_LABEL_RU: Record<string, string> = {
  aid: 'Помощь',
  'administer-first-aid': 'Первая помощь',
  'avert-gaze': 'Отвести взгляд',
  balance: 'Равновесие',
  'battle-medicine': 'Боевая медицина',
  'bon-mot': 'Острота',
  climb: 'Карабкаться',
  coerce: 'Принуждение',
  'command-an-animal': 'Приказать животному',
  'conceal-an-object': 'Спрятать предмет',
  'cover-tracks': 'Замести следы',
  craft: 'Ремесло',
  'create-a-diversion': 'Создать отвлечение',
  demoralize: 'Деморализовать',
  'dirty-trick': 'Грязный трюк',
  'disable-device': 'Обезвредить устройство',
  disarm: 'Обезоружить',
  'earn-income': 'Заработок',
  escape: 'Освободиться',
  feint: 'Финт',
  'gather-information': 'Сбор сведений',
  grapple: 'Захватить',
  hide: 'Скрыться',
  'high-jump': 'Прыжок в высоту',
  leap: 'Прыжок',
  lie: 'Ложь',
  'long-jump': 'Прыжок в длину',
  'make-an-impression': 'Произвести впечатление',
  'palm-an-object': 'Ловкость рук',
  perform: 'Выступление',
  'pick-a-lock': 'Взлом замка',
  'point-out': 'Указать на цель',
  'recall-knowledge': 'Вспомнить знания',
  repair: 'Починить',
  reposition: 'Переместить',
  request: 'Просьба',
  seek: 'Поиск',
  'sense-motive': 'Прочитать намерения',
  shove: 'Толкнуть',
  sneak: 'Красться',
  squeeze: 'Протиснуться',
  steal: 'Украсть',
  subsist: 'Пропитание',
  swim: 'Плыть',
  'take-cover': 'Укрыться',
  track: 'Выслеживание',
  'treat-disease': 'Лечение болезни',
  'treat-poison': 'Лечение яда',
  'treat-wounds': 'Лечение ран',
  trip: 'Сбить с ног',
  'tumble-through': 'Проскочить',
};

const DURATION_OR_COUNT_RE = new RegExp(
  `${W_START}(?:раунд${W_TAIL}|ход(?:а|ов)?|минут${W_TAIL}|час(?:а|ов)?|дн${W_TAIL}|сут${W_TAIL}|недел${W_TAIL}|месяц${W_TAIL}|год(?:а|ов)?|лет|заряд${W_TAIL}|перезаряд${W_TAIL}|откат${W_TAIL}|цел${W_TAIL}|существ${W_TAIL}|снаряд${W_TAIL}|round${W_TAIL}|turn${W_TAIL}|minute${W_TAIL}|hour${W_TAIL}|day${W_TAIL}|week${W_TAIL}|months?|years?|recharge|cooldown|charges?|targets?|creatures?|duration)${W_END}`,
  'i',
);
const BEFORE_PLAIN_RE = /(?:перезаряд[а-яё]*|откат[а-яё]*|длится|через|в\s+течение|recharge|duration|lasts)\s*:?\s*$/i;
const HEALING_RE = new RegExp(
  `${W_START}(?:исцел${W_TAIL}|лечит${W_TAIL}|лечени${W_TAIL}|восстанавл${W_TAIL}|пз|оз|очк${W_TAIL}\\s+(?:жизн${W_TAIL}|здоров${W_TAIL})|hp|heal${W_TAIL}|hit\\s*points?)${W_END}`,
  'i',
);
const DAMAGE_WORD_RE = new RegExp(`${W_START}(?:урон${W_TAIL}|damage)${W_END}`, 'i');

export type TextRollKind = 'damage' | 'healing' | 'plain';

export interface TextRollMatch {
  raw: string;
  expr: string;
  kind: TextRollKind;
  types: string[];
  start: number;
  end: number;
}

export interface TextDamageMatch {
  raw: string;
  expr: string;
  types: string[];
  start: number;
  end: number;
}

function localSliceBefore(text: string): string {
  const idx = Math.max(text.lastIndexOf('.'), text.lastIndexOf(';'), text.lastIndexOf('!'), text.lastIndexOf('?'), text.lastIndexOf(','));
  return idx >= 0 ? text.slice(idx + 1) : text;
}

function localSliceAfter(text: string): string {
  const punct = text.search(/[.;!?,()]/);
  const nextDice = text.search(/\d+\s*[dдкDДК]\s*\d+/);
  const cut = [punct, nextDice].filter((n) => n >= 0);
  return cut.length ? text.slice(0, Math.min(...cut)) : text;
}

function clauseSliceAfter(text: string): string {
  const punct = text.search(/[.;!?]/);
  return punct >= 0 ? text.slice(0, punct) : text;
}

function classifyInlineRoll(before: string, after: string, contextText: string): { kind: TextRollKind; types: string[] } {
  const localBefore = localSliceBefore(before);
  const localAfter = localSliceAfter(after);
  const localTypes = detectDamageTypes(localAfter);
  if (localTypes.length > 0 || DAMAGE_WORD_RE.test(localAfter)) {
    return { kind: 'damage', types: localTypes };
  }
  const hasBareNaPlain = /(?:^|\s)на\s*$/i.test(localBefore) && !/(?:увелич|уменьш|дополнит|урон|исцел|восстан|лечит|лечени|оз|пз|hp|damage|heal)/i.test(localBefore);
  if (DURATION_OR_COUNT_RE.test(localAfter) || BEFORE_PLAIN_RE.test(localBefore) || hasBareNaPlain) {
    return { kind: 'plain', types: [] };
  }
  if (HEALING_RE.test(`${localBefore} ${localAfter}`)) {
    return { kind: 'healing', types: ['healing'] };
  }
  const clauseAfter = clauseSliceAfter(after);
  const clauseTypes = detectDamageTypes(clauseAfter);
  if (clauseTypes.length > 0 || DAMAGE_WORD_RE.test(clauseAfter) || DAMAGE_WORD_RE.test(contextText)) {
    return { kind: 'damage', types: clauseTypes };
  }
  if (HEALING_RE.test(contextText)) return { kind: 'healing', types: ['healing'] };
  return { kind: 'damage', types: [] };
}

/** Извлекает кликабельные формулы костей из простого текста, различая урон, лечение и длительность/количество. */
export function findTextRolls(text: string): TextRollMatch[] {
  if (!/[dдкDДК]/.test(text)) return [];
  const matches: TextRollMatch[] = [];
  for (const match of text.matchAll(PLAIN_DICE_RE)) {
    const start = match.index ?? 0;
    const raw = match[1]!;
    const expr = sanitizeDiceExpr(raw);
    const parts = /^(\d+)d(\d+)/i.exec(expr);
    const count = parts ? Number(parts[1]) : 0;
    const faces = parts ? Number(parts[2]) : 0;
    if (count < 1 || count > 99 || faces < 2 || faces > 100) continue;
    const before = text.slice(Math.max(0, start - 28), start);
    const after = text.slice(start + raw.length, start + raw.length + 48);
    const { kind, types } = classifyInlineRoll(before, after, `${localSliceBefore(before)} ${clauseSliceAfter(after)}`);
    // Броски d20 без явного типа урона рядом обозначают проверку/испытание, а не урон.
    if (faces === 20 && types.length === 0) continue;
    matches.push({
      raw,
      expr,
      kind,
      types,
      start,
      end: start + raw.length,
    });
  }
  return matches;
}

/** Извлекает кликабельные формулы урона из простого текста (2d4, 3d4, 5d4, 2к6), пропуская чистые d20-проверки. */
export function findTextDamage(text: string): TextDamageMatch[] {
  return findTextRolls(text)
    .filter((hit) => hit.kind !== 'plain')
    .map(({ raw, expr, types, start, end }) => ({ raw, expr, types, start, end }));
}

function appendTextWithDice(to: Node, text: string, context: RichContext): void {
  const hits = context.actions?.damage || context.actions?.plainRoll ? findTextRolls(text) : [];
  const areaHits = context.actions?.template ? findTextTemplates(text) : [];
  if (!hits.length && !areaHits.length) {
    to.appendChild(document.createTextNode(text));
    return;
  }
  type Seg =
    | { kind: 'roll'; start: number; end: number; hit: TextRollMatch }
    | { kind: 'area'; start: number; end: number; area: TextTemplateMatch };
  const merged: Seg[] = [
    ...hits.map((hit): Seg => ({ kind: 'roll', start: hit.start, end: hit.end, hit })),
    ...areaHits.map((area): Seg => ({ kind: 'area', start: area.start, end: area.end, area })),
  ].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const filtered: Seg[] = [];
  let cursor = 0;
  for (const seg of merged) {
    if (seg.start < cursor) continue;
    filtered.push(seg);
    cursor = seg.end;
  }
  let last = 0;
  for (const seg of filtered) {
    if (seg.kind === 'area') {
      if (seg.start > last) to.appendChild(document.createTextNode(text.slice(last, seg.start)));
      const button = document.createElement('span');
      button.className = 'inline-template active';
      button.dataset['templateShape'] = seg.area.shape;
      button.dataset['templateDistance'] = String(seg.area.distance);
      button.dataset['templateWidth'] = seg.area.width ? String(seg.area.width) : '';
      button.dataset['templateLabel'] = seg.area.raw.trim();
      button.textContent = `⌖ ${seg.area.raw.trim()}`;
      button.title = 'Нажми, чтобы разместить область на карте';
      button.setAttribute('role', 'button');
      button.tabIndex = 0;
      to.appendChild(button);
      last = seg.end;
      continue;
    }
    const hit = seg.hit;
    if (hit.kind === 'plain' && !context.actions?.plainRoll) continue;
    if (hit.kind !== 'plain' && !context.actions?.damage) continue;
    if (hit.start > last) to.appendChild(document.createTextNode(text.slice(last, hit.start)));
    const button = document.createElement('span');
    if (hit.kind === 'plain') {
      button.className = 'inline-roll active';
      button.dataset['plainRollFormula'] = hit.expr;
      button.dataset['plainRollLabel'] = hit.raw.trim();
      button.textContent = hit.raw;
      button.title = 'Нажми, чтобы бросить кубики';
    } else {
      button.className = hit.kind === 'healing' ? 'inline-damage active heal' : 'inline-damage active';
      button.dataset['damageFormula'] = hit.types.length ? `${hit.expr}[${hit.types.join(',')}]` : hit.expr;
      button.dataset['damageTypes'] = hit.types.join(',');
      button.dataset['damageLabel'] =
        hit.kind === 'healing'
          ? `${hit.expr} (лечение)`
          : hit.types.length
            ? `${hit.expr} (${hit.types.map((t) => context.labels.damage[t] ?? t).join(', ')})`
            : hit.raw.trim();
      button.textContent = hit.raw;
      button.title = hit.kind === 'healing' ? 'Нажми, чтобы бросить лечение' : 'Нажми, чтобы бросить урон';
    }
    button.setAttribute('role', 'button');
    button.tabIndex = 0;
    to.appendChild(button);
    last = hit.end;
  }
  if (last < text.length) to.appendChild(document.createTextNode(text.slice(last)));
}

export interface TextTemplateMatch {
  raw: string;
  shape: 'burst' | 'cone' | 'line' | 'emanation';
  distance: number;
  width: number | null;
  start: number;
  end: number;
}

function shapeFromWord(word: string): 'burst' | 'cone' | 'line' | 'emanation' | null {
  const low = word.toLowerCase();
  if (low.startsWith('конус') || low === 'cone') return 'cone';
  if (low.startsWith('всплеск') || low.startsWith('взрыв') || low === 'burst') return 'burst';
  if (low.startsWith('лини') || low === 'line') return 'line';
  if (low.startsWith('эманац') || low === 'emanation') return 'emanation';
  return null;
}

const RU_SHAPE_PART = '(?:конус(?:а|у|е|ом|ов|ах|ам|ами|ы)?|всплеск(?:а|у|е|ом|ов|ах|ам|ами|и)?|взрыв(?:а|у|е|ом|ов|ах|ам|ами|ы)?|лини(?:я|и|ю|ей|й|ям|ях|ями)|эманаци(?:я|и|ю|ей|й|ям|ях|ями)|cone|burst|line|emanation)';
const TEXT_AREA_AFTER_RE = new RegExp(`(?<![A-Za-zА-Яа-яЁё0-9])(${RU_SHAPE_PART})\\s+(\\d{1,3})\\s*(?:фут(?:ов|ах|ам|ами|а|ы|е|у)?|фт\\.?|feet|foot|ft\\.?)(?![A-Za-zА-Яа-яЁё0-9])`, 'gi');
const TEXT_AREA_BEFORE_RE = new RegExp(`(?<![A-Za-zА-Яа-яЁё0-9])(\\d{1,3})(?:[-‑\\s]+(?:футов(?:ый|ой|ого|ому|ым|ом|ая|ую|ое|ые|ых|ыми)?|фт\\.?|foot|feet|ft\\.?))\\s+(${RU_SHAPE_PART})(?![A-Za-zА-Яа-яЁё0-9])`, 'gi');

/** Находит текстовые упоминания областей («конус 15 фт», «30-футовая эманация», «20-foot burst») без @Template[...]. */
export function findTextTemplates(text: string): TextTemplateMatch[] {
  if (!/(?:конус|всплеск|взрыв|лини|эманац|cone|burst|line|emanation)/i.test(text)) return [];
  const matches: TextTemplateMatch[] = [];
  for (const m of text.matchAll(TEXT_AREA_AFTER_RE)) {
    const start = m.index ?? 0;
    const raw = m[0]!;
    const shape = shapeFromWord(m[1]!);
    const distance = Number(m[2]);
    if (!shape || !Number.isFinite(distance) || distance < 5 || distance > 300) continue;
    matches.push({ raw, shape, distance, width: shape === 'line' ? 5 : null, start, end: start + raw.length });
  }
  for (const m of text.matchAll(TEXT_AREA_BEFORE_RE)) {
    const start = m.index ?? 0;
    const raw = m[0]!;
    const distance = Number(m[1]);
    const shape = shapeFromWord(m[2]!);
    if (!shape || !Number.isFinite(distance) || distance < 5 || distance > 300) continue;
    matches.push({ raw, shape, distance, width: shape === 'line' ? 5 : null, start, end: start + raw.length });
  }
  return matches.sort((a, b) => a.start - b.start);
}

/** Последняя часть ссылки — название или идентификатор записи. */
function fallbackName(uuid: string): string {
  return uuid.split('.').pop() ?? uuid;
}

function humanize(slug: string): string {
  return slug.replace(/-/g, ' ');
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Адрес иконки записи. null — своей иконки нет, нужен значок по виду записи. */
/**
 * Откуда брать файл иконки: набор («pf2e» — иконки системы, «campaign» — картинки кампании) и путь в нём.
 * В Ложе — свой адрес lodge-asset://; телефон берёт их у Ложи по сети (setAssetUrl). null — взять неоткуда.
 */
type AssetUrl = (set: 'pf2e' | 'campaign', path: string) => string | null;
let assetUrl: AssetUrl = (set, path) => `lodge-asset://${set}/${path}`;

export function setAssetUrl(resolver: AssetUrl): void {
  assetUrl = resolver;
}

export function iconUrl(img: string | null | undefined): string | null {
  if (img?.startsWith('data:image/')) return img;
  // Своя картинка, прикреплённая Ведущим: лежит в папке кампании.
  if (img?.startsWith('campaign-assets/')) return assetUrl('campaign', img.slice('campaign-assets/'.length));
  // Коммерческие иконки Foundry (systems/pf2e/...) исключены из публикации — рисуем свои заглушки.
  return null;
}
