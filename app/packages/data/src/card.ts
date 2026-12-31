/**
 * Карточка записи библиотеки: из записи PF2e собирает готовое к показу описание — заголовок, признаки,
 * строки «подпись: значение» и блоки текста. Экран карточку только рисует, ничего не вычисляя;
 * поэтому Ложа и Путеискатель показывают одно и то же.
 */
import { parseAfflictionFromHtml, type ParsedAffliction } from './affliction-parse.ts';
import { Glossary, humanize, signed, type TraitInfo } from './glossary.ts';
import { addHeightenFormula, expandLocalizeTags, heightenState, levelScalingState, persistentRolls, resolveActorFormulas, splitHeightened, splitLevelScaling, withRank, type FormulaContext } from './spell-text.ts';

type Json = Record<string, unknown>;

export interface Fact {
  label: string;
  /** Текст; может содержать вставки @UUID[...], @Check[...] — их разбирает экран. */
  value: string;
  /** Значок действий перед значением: '1', '2', '3', 'R', 'F'. */
  glyph?: string | null;
}

export interface CardEntry {
  name: string;
  glyph: string | null;
  traits: TraitInfo[];
  /** Короткая строка после названия: бонус атаки и урон, КС заклинаний. */
  line: string | null;
  html: string | null;
  /** Если способность содержит яд, болезнь или проклятие — готовые данные для кнопки «Наложить недуг». */
  affliction?: ParsedAffliction | null;
}

/** Строка блока усиления: «(+1)» или «(3-й)» и что она даёт; active — действует на этом ранге. */
export interface HeightenRowView {
  label: string;
  html: string;
  active: boolean;
}

export type CardBlock =
  | { type: 'facts'; title: string | null; facts: Fact[] }
  | { type: 'html'; title: string | null; html: string }
  | { type: 'entries'; title: string | null; entries: CardEntry[] }
  /**
   * Усиление заклинания или рост по уровню черты/импульса отдельной рамкой.
   * rank — ранг заклинания или уровень персонажа; null — карточка из библиотеки, без пометки «применено».
   */
  | { type: 'heighten'; title: string; unit?: 'rank' | 'level'; rank: number | null; applied: boolean | null; summary: string | null; rows: HeightenRowView[] };

export interface CardView {
  uuid: string;
  kind: string;
  type: string;
  name: string;
  nameEn: string;
  /** «Заклинание 3», «Существо −1», «Оружие 0». */
  subtitle: string;
  img: string | null;
  rarity: string | null;
  traits: TraitInfo[];
  source: string | null;
  remaster: boolean;
  /** 0 — без перевода, 1 — только название, 2 — полностью. */
  translated: number;
  /** Встроенное заклинание свитка или палочки — открывается на своём ранге. */
  embeddedSpell?: { uuid: string; name: string; rank: number } | null;
  /** Свой эффект Ведущего (можно повесить копию на другую цель). */
  customEffect?: boolean;
  /** Способность/черта, на которую можно наложить эффект кнопкой ◎ прямо в заголовке карточки. */
  actionEffect?: { itemId?: string | null; uuid?: string | null; name: string } | null;
  blocks: CardBlock[];
}

/** Что карточке известно о записи помимо самой записи. */
export interface CardMeta {
  uuid: string;
  kind: string;
  type: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  /** Категория записи из оглавления (для класса: игрока, спутника или последователя). */
  category?: string | null;
  img: string | null;
  source: string | null;
  remaster: boolean;
  translated: number;
  /**
   * Заклинание из листа на своём ранге: ранг, базовый ранг и урон на этом ранге.
   * Карточка открывается сразу усиленной: в подзаголовке ранг, урон в тексте — уже на этом ранге.
   */
  heightened?: {
    rank: number;
    baseRank: number;
    damage: { formula: string; type: string }[];
    overrides?: {
      area?: { type?: string | null; value?: number | null; details?: string | null } | null;
      range?: string | null;
      duration?: string | null;
      target?: string | null;
    } | null;
  } | null;
  /** Контекст актёра/предмета для расчёта формул (@actor.level, модификаторы, КС класса, уровень масштабирования). */
  formulaContext?: FormulaContext | null;
  /** Готовый эффект способности для кнопки ◎ в заголовке карточки. */
  actionEffect?: { itemId?: string | null; uuid?: string | null; name: string } | null;
}

const PHYSICAL = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'kit']);
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/** @param doc запись с уже наложенным переводом */
export function buildCard(meta: CardMeta, doc: Json, glossary: Glossary): CardView {
  const system = obj(doc['system']);
  const traitSlugs = strings(get(system, 'traits.value'));
  const card: CardView = {
    uuid: meta.uuid,
    kind: meta.kind,
    type: meta.type,
    name: String(doc['name'] ?? meta.nameEn),
    nameEn: meta.nameEn,
    subtitle: glossary.kind(meta.kind) + (meta.level === null ? '' : ` ${level(meta.level)}`),
    img: meta.img,
    rarity: meta.rarity,
    traits: traitSlugs.map((slug) => glossary.trait(slug)),
    source: meta.source,
    remaster: meta.remaster,
    translated: meta.translated,
    ...(meta.actionEffect ? { actionEffect: meta.actionEffect } : {}),
    blocks: [],
  };

  const baseItemLevel = meta.level ?? num(get(system, 'level.value')) ?? 1;
  const fctx = buildFormulaContext(meta, system, baseItemLevel);

  switch (meta.kind) {
    case 'spell':
      spellCard(card, system, glossary, meta.heightened ?? null, fctx);
      break;
    case 'feat':
      card.subtitle = `${glossary.featCategory(text(system['category']) ?? 'other')}${meta.level === null ? '' : ` ${meta.level}`}`;
      facts(card, null, [
        actionFact(system, glossary),
        fact('Предпосылки', prerequisites(system)),
        fact('Частота', frequency(system)),
      ]);
      featOrActionDescription(card, system, fctx, baseItemLevel, glossary);
      break;
    case 'action':
      facts(card, null, [actionFact(system, glossary)]);
      featOrActionDescription(card, system, fctx, baseItemLevel, glossary);
      break;
    case 'equipment':
      equipmentCard(card, meta, system, glossary, obj(get(doc, 'flags.lodge.card')), fctx);
      break;
    case 'creature':
    case 'familiar':
      creatureCard(card, doc, system, glossary, fctx);
      break;
    case 'character':
      characterCard(card, doc, system, glossary);
      break;
    case 'hazard':
      hazardCard(card, doc, system, glossary, fctx);
      break;
    case 'vehicle':
      vehicleCard(card, system, glossary);
      break;
    case 'ancestry':
      facts(card, null, [
        fact('Очки здоровья', num(system['hp'])),
        fact('Размер', text(system['size']) && glossary.size(String(system['size']))),
        fact('Скорость', feet(system['speed'])),
        fact('Повышения атрибутов', boosts(system['boosts'], glossary)),
        fact('Недостаток', boosts(system['flaws'], glossary)),
        fact('Языки', strings(get(system, 'languages.value')).map((slug) => glossary.language(slug)).join(', ')),
        fact('Доп. языки на выбор', strings(get(system, 'additionalLanguages.value')).map((slug) => glossary.language(slug)).join(', ')),
        fact('Зрение', text(system['vision']) && system['vision'] !== 'normal' ? glossary.sense(String(system['vision'])) : null),
      ]);
      description(card, system, fctx);
      break;
    case 'heritage':
      facts(card, null, [fact('Родословная', text(get(system, 'ancestry.name')))]);
      description(card, system, fctx);
      break;
    case 'background':
      facts(card, null, [
        fact('Повышения атрибутов', boosts(system['boosts'], glossary)),
        fact('Навыки', [...strings(get(system, 'trainedSkills.value')).map((slug) => glossary.skill(slug)), ...strings(get(system, 'trainedSkills.lore'))].join(', ')),
        fact('Черта', grantedItems(system)),
      ]);
      description(card, system, fctx);
      break;
    case 'class':
      if (meta.category && meta.category !== 'player') card.subtitle = glossary.category('class', meta.category);
      facts(card, null, [
        fact('Очки здоровья за уровень', num(system['hp'])),
        fact('Ключевой атрибут', strings(get(system, 'keyAbility.value')).map((slug) => glossary.abilityFull(slug)).join(' или ')),
        fact('Особенности', grantedItems(system)),
      ]);
      description(card, system, fctx);
      break;
    case 'deity':
      deityCard(card, system, glossary);
      break;
    case 'effect': {
      const rules = list(system['rules']);
      const isCustom =
        Boolean(get(doc, 'flags.lodge.customEffect')) ||
        (!text(get(doc, '_stats.compendiumSource')) &&
          !text(get(doc, 'flags.core.sourceId')) &&
          rules.some((rule) => rule['key'] === 'FlatModifier') &&
          !text(get(system, 'description.value')));
      if (isCustom) card.customEffect = true;
      const summary = effectRuleFacts(rules, glossary);
      facts(card, null, [fact('Длительность', effectDuration(system)), ...summary]);
      description(card, system, fctx);
      break;
    }
    case 'journal':
      for (const page of list(doc['pages'])) {
        const html = text(get(page, 'text.content'));
        if (html) card.blocks.push({ type: 'html', title: text(page['name']), html });
      }
      break;
    case 'table':
      if (text(doc['description'])) card.blocks.push({ type: 'html', title: null, html: String(doc['description']) });
      card.blocks.push({
        type: 'facts',
        title: text(doc['formula']) ? `Бросок ${String(doc['formula'])}` : null,
        facts: list(doc['results']).map((row) => {
          const range = Array.isArray(row['range']) ? (row['range'] as number[]) : [];
          const link = text(row['documentUuid']);
          const name = text(row['name']) ?? text(row['text']) ?? text(row['description']) ?? '';
          return { label: range[0] === range[1] ? String(range[0] ?? '') : `${range[0]}–${range[1]}`, value: link ? `@UUID[${link}]{${name}}` : name };
        }),
      });
      break;
    default:
      description(card, system, fctx);
  }

  // Редкость и размер — первыми среди признаков, как в книгах.
  const lead: TraitInfo[] = [];
  if (meta.rarity && meta.rarity !== 'common') lead.push({ slug: `rarity-${meta.rarity}`, label: glossary.rarity(meta.rarity), description: null });
  const size = text(get(system, 'traits.size.value'));
  if (size && ['creature', 'hazard', 'vehicle', 'familiar', 'character'].includes(meta.kind)) {
    lead.push({ slug: 'size', label: glossary.size(size), description: null });
  }
  card.traits = [...lead, ...card.traits];
  return card;
}

// --- Заклинание -----------------------------------------------------------------------------------

function spellCard(card: CardView, system: Json, glossary: Glossary, heightened: CardMeta['heightened'] = null, fctx?: FormulaContext): void {
  const traits = strings(get(system, 'traits.value'));
  const kind = isObj(system['ritual']) ? 'ritual' : traits.includes('cantrip') ? 'cantrip' : traits.includes('focus') ? 'focus' : 'spell';
  card.subtitle = `${glossary.spellKind(kind)} ${num(get(system, 'level.value')) ?? ''}`.trim();
  const raised = heightened && heightened.rank > heightened.baseRank ? heightened : null;
  if (heightened && (raised || kind === 'cantrip' || kind === 'focus')) card.subtitle = `${card.subtitle} · на ${heightened.rank} ранге`;
  // Ранг в строках-бросках: из листа — свой, из библиотеки — базовый.
  const baseRank = heightened?.baseRank ?? num(get(system, 'level.value')) ?? 1;
  const rank = heightened?.rank ?? baseRank;
  const rankedHtml = withRank(text(get(system, 'description.value')) ?? '', rank, baseRank);
  const resolvedHtml = fctx ? resolveActorFormulas(rankedHtml, { ...fctx, rank, itemLevel: rank }) : rankedHtml;
  const parts = splitHeightened(resolvedHtml);
  const persistent = persistentRolls(parts.before + parts.after);
  const time = text(get(system, 'time.value'));
  const save = text(get(system, 'defense.save.statistic'));
  const passive = text(get(system, 'defense.passive.statistic'));
  const state = heightened ? heightenState(parts.rows, rank, baseRank) : null;
  const ov = raised?.overrides ?? null;
  const areaObj = ov?.area ? { ...obj(system['area']), ...ov.area } : { ...obj(system['area']) };
  let rangeVal = ov?.range !== undefined ? ov.range : text(get(system, 'range.value'));
  let durationVal = ov?.duration !== undefined ? ov.duration : text(get(system, 'duration.value'));
  let targetVal = ov?.target !== undefined ? ov.target : text(get(system, 'target.value'));
  let areaVal = text(areaObj['type'])
    ? `${glossary.areaShape(String(areaObj['type']))} ${feet(areaObj['value']) ?? ''}`.trim()
    : text(areaObj['details']);

  if (raised && state) {
    const activeRows = state.rows.filter((r) => r.active);
    const patched = patchSpellHeaderFromHeighten(
      { area: areaVal, areaFeet: num(areaObj['value']), areaType: text(areaObj['type']), range: rangeVal, duration: durationVal, target: targetVal },
      activeRows,
      glossary,
      ov,
    );
    areaVal = patched.area;
    rangeVal = patched.range;
    durationVal = patched.duration;
    targetVal = patched.target;
  }

  facts(card, null, [
    fact('Обычаи', strings(get(system, 'traits.traditions')).map((slug) => glossary.tradition(slug).toLowerCase()).join(', ')),
    time ? { label: 'Сотворение', ...castTime(time) } : null,
    fact('Дистанция', rangeVal),
    fact('Область', areaVal),
    fact('Цели', targetVal),
    fact('Защита', save ? `${get(system, 'defense.save.basic') === true ? 'простой спасбросок ' : ''}${glossary.save(save)}` : passive ? (passive === 'ac' ? 'КБ' : humanize(passive)) : null),
    fact('Длительность', [get(system, 'duration.sustained') === true ? 'поддерживаемое' : null, durationVal].filter(Boolean).join(', ')),
    fact('Требования', text(system['requirements'])),
    fact('Цена', text(get(system, 'cost.value'))),
    fact('Основная проверка', text(get(system, 'ritual.primary.check'))),
    fact('Вторичные заклинатели', num(get(system, 'ritual.secondary.casters'))),
    fact('Вторичные проверки', text(get(system, 'ritual.secondary.checks'))),
    raised && (raised.damage.length || persistent.length) ? fact(`Урон на ${raised.rank} ранге`, damageLine(raised.damage, persistent, glossary)) : null,
  ]);
  let before = parts.before;
  if (raised) {
    // Урон в тексте — уже усиленный: «@Damage[6d6[fire]]» на 5 ранге становится «@Damage[10d6[fire]]».
    const base = Object.values(obj(system['damage'])).map((item) => String(obj(item)['formula'] ?? ''));
    raised.damage.forEach((item, index) => {
      const from = base[index];
      if (!from || from === item.formula) return;
      const escapedFrom = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      before = before
        .replace(new RegExp(`@Damage\\[\\(?${escapedFrom}\\)?\\[`, 'g'), `@Damage[${item.formula}[`);
    });
  }
  htmlBlock(card, null, before);
  if (parts.rows.length) {
    // Усиление — своей рамкой. Из листа: какая строка действует на этом ранге и что она даёт.
    card.blocks.push({
      type: 'heighten',
      title: 'Усиление',
      unit: 'rank',
      rank: heightened ? rank : null,
      applied: state ? state.applied : null,
      summary: state?.summary ?? null,
      rows: parts.rows.map((row, index) => ({ label: row.label, html: row.html, active: state?.rows[index]?.active ?? false })),
    });
  }
  htmlBlock(card, null, parts.after);
  htmlBlock(card, 'Заметки Ведущего', text(get(system, 'description.gm')));
}

function patchSpellHeaderFromHeighten(
  header: { area: string | null; areaFeet: number | null; areaType: string | null; range: string | null; duration: string | null; target: string | null },
  activeRows: { kind: 'interval' | 'fixed' | 'other'; times: number; html: string }[],
  glossary: Glossary,
  ov: NonNullable<CardMeta['heightened']>['overrides'],
): { area: string | null; range: string | null; duration: string | null; target: string | null } {
  let { area, areaFeet, areaType, range, duration, target } = header;
  const plain = (s: string): string =>
    s
      .replace(/@Unit\[[^|\]]+\|(\d+)\]\{([^}]+)\}/g, '$2')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  for (const row of activeRows) {
    const txt = plain(row.html);
    const mult = row.kind === 'interval' ? Math.max(1, row.times) : 1;

    // 1. Дистанция (если не задано структурным override)
    if (ov?.range === undefined) {
      const mRangeTo = /(?:дистанция(?:\s+заклинания)?\s+увеличивается\s+до|range(?:\s+of\s+the\s+spell)?\s+increases\s+to)\s+(\d[\d\s]*(?:фут[а-я]*|фт|мил[а-я]*|feet|foot|mile[s]?))/i.exec(txt);
      if (mRangeTo) {
        range = mRangeTo[1]!.trim();
      } else {
        const mRangeBy = /(?:дистанция(?:\s+заклинания)?\s+увеличивается\s+на|range(?:\s+of\s+the\s+spell)?\s+increases\s+by)\s+(\d+)\s*(?:фут|фт|feet|foot)/i.exec(txt);
        const curRange = range ? /(\d+)\s*(?:фут|фт|feet|foot)/i.exec(range) : null;
        if (mRangeBy && curRange) {
          range = `${Number(curRange[1]) + Number(mRangeBy[1]) * mult} фт`;
        }
      }
    }

    // 2. Длительность (если не задано структурным override)
    if (ov?.duration === undefined) {
      const mDur = /(?:длительность|продолжительность)(?:\s+заклинания)?\s+(?:увеличивается\s+до|становится|—)?\s*([^.,;<]+?)(?=\s*(?:[.,;]|$))/i.exec(txt) ??
        /(?:maximum\s+)?duration(?:\s+you\s+can\s+sustain\s+the\s+spell|\s+of\s+the\s+spell)?\s+increases\s+to\s+([^.,;<]+?)(?=\s*(?:[.,;]|$))/i.exec(txt);
      if (mDur && /(?:раунд|мин|час|дн|суток|недел|месяц|год|приготовлен|round|min|hour|day|week|month|year|daily\s+preparation)/i.test(mDur[1]!)) {
        duration = mDur[1]!.trim();
      }
    }

    // 3. Цели (если не задано структурным override)
    if (ov?.target === undefined) {
      const mTargetTo = /(?:вы\s+можете\s+выбрать\s+(?:целями|целью)\s+(?:вплоть\s+до|до)\s+([^.,;]+)|число\s+целей\s+увеличивается\s+до\s+([^.,;]+)|target\s+(?:up\s+to\s+\d+[^.,;]*|any\s+number\s+of\s+creatures[^.,;]*))/i.exec(txt);
      if (mTargetTo) {
        const picked = (mTargetTo[1] ?? mTargetTo[2] ?? mTargetTo[0]).replace(/^target\s+/i, '').trim();
        if (picked) target = picked;
      } else {
        const mTargetAdd = /(?:выберите|выбрать\s+(?:в\s+качестве\s+цели\s+)?|число\s+целей\s+увеличивается\s+на|target\s+an\s+additional|additional)\s+(\d+)\s+(?:дополнительн|существ|цел|creature|target)/i.exec(txt);
        const curTarget = target ? /^(\d+)\s+(.+)$/.exec(target.trim()) : null;
        if (mTargetAdd && curTarget) {
          target = `${Number(curTarget[1]) + Number(mTargetAdd[1]) * mult} ${curTarget[2]}`;
        } else if (/(?:любое\s+число\s+целей|любое\s+количество\s+(?:существ|целей)|any\s+number\s+of\s+(?:creatures|targets))/i.test(txt)) {
          target = 'любое число целей';
        }
      }
    }

    // 4. Область (если не задано структурным override и не посчитано из interval.area)
    if (ov?.area === undefined) {
      const mAreaBy = /(?:начальный\s+радиус|радиус(?:\s+(?:эманации|всплеска|взрыва|ауры|области))?|область(?:\s+заклинания)?|эманация|размер\s+эманации)\s+(?:и\s+[^,]+?\s+)?увеличива(?:ется|ются)\s+на\s+(\d+)\s*(?:фут|фт)/i.exec(txt) ??
        /(?:radius|emanation|burst|cone|line|area)[^.]*?increases?\s+by\s+(\d+)\s*(?:feet|foot)/i.exec(txt);
      const mAreaTo = /(?:радиус(?:\s+(?:эманации|всплеска|области))?|область)\s+увеличивается\s+до\s+(\d[\d\s]*(?:фут[а-я]*|фт|мил[а-я]*)|(\d+)‑футов[а-я]*)/i.exec(txt) ??
        /(?:radius|area)[^.]*?increases?\s+to\s+(\d[\d,\s]*(?:feet|foot|mile[s]?))/i.exec(txt);
      if (mAreaTo) {
        const shapeLabel = areaType ? `${glossary.areaShape(areaType)} ` : '';
        const val = mAreaTo[2] ? `${mAreaTo[2]} фт` : mAreaTo[1]!.replace(/\s+/g, ' ').trim();
        area = `${shapeLabel}${val}`.trim();
      } else if (mAreaBy && areaFeet !== null && areaFeet > 0) {
        areaFeet += Number(mAreaBy[1]) * mult;
        const shapeLabel = areaType ? `${glossary.areaShape(areaType)} ` : '';
        area = `${shapeLabel}${areaFeet} фт`.trim();
      }
    }
  }
  return { area, range, duration, target };
}

/** «4d4 огонь; продолжительный 3d4 или 3d6 огонь» — урон заклинания на ранге и продолжительный из строк-бросков. */
function damageLine(damage: { formula: string; type: string }[], persistent: { formula: string; types: string[] }[], glossary: Glossary): string {
  const parts = damage.map((item) => `${item.formula}${item.type ? ` ${glossary.damageType(item.type).toLowerCase()}` : ''}`);
  const byType = new Map<string, string[]>();
  for (const item of persistent) {
    const type = item.types.map((slug) => glossary.damageType(slug).toLowerCase()).join(' ');
    const list = byType.get(type) ?? [];
    if (!list.includes(item.formula)) list.push(item.formula);
    byType.set(type, list);
  }
  const lines = [parts.join(' + ')].filter(Boolean);
  for (const [type, formulas] of byType) lines.push(`продолжительный ${formulas.join(' или ')}${type ? ` ${type}` : ''}`);
  return lines.join('; ');
}

/** Все тексты карточки — чтобы найти в них ссылки. */
export function cardTexts(card: CardView): string[] {
  const texts: string[] = [];
  for (const block of card.blocks) {
    if (block.type === 'html') texts.push(block.html);
    if (block.type === 'facts') for (const fact of block.facts) texts.push(fact.value);
    if (block.type === 'entries') for (const entry of block.entries) texts.push(entry.html ?? '', entry.line ?? '');
    if (block.type === 'heighten') texts.push(block.summary ?? '', ...block.rows.map((row) => row.html));
  }
  return texts;
}

/** Время сотворения: «2» → значок двух действий; «1 minute» → текстом. */
function castTime(time: string): { value: string; glyph: string | null } {
  if (/^[123]$/.test(time)) return { value: '', glyph: time };
  if (time === 'reaction') return { value: 'реакция', glyph: 'R' };
  if (time === 'free') return { value: 'свободное действие', glyph: 'F' };
  const range = /^([123]) (?:to|or) ([123])$/.exec(time);
  if (range) return { value: `от ${range[1]} до ${range[2]} действий`, glyph: null };
  return { value: time, glyph: null };
}

// --- Снаряжение -----------------------------------------------------------------------------------

/** extra — руны и материал вещи персонажа подписями (движок кладёт их в flags.lodge.card). */
const MATERIAL_NOTES: Record<string, string> = {
  silver: 'Снимает иммунитет/сопротивление существ, уязвимых к серебру (дьяволы, оборотни).',
  dawnsilver: 'Рассветное серебро: свойства серебра, легче и прочнее (в бою преодолевает слабости к серебру).',
  'cold-iron': 'Смертельно для демонов и фей; срабатывает их уязвимость к холодному железу.',
  adamantine: 'Игнорирует до половины твёрдости (до 20 для стандартного / 40 для высшего); повышенная прочность.',
  orichalcum: 'Усиленная прочность; на оружии/броне высокого ранга допускает дополнительную руну.',
  duskwood: 'Лёгкая древесина (как замена стали для луков, щитов, палиц).',
  abysium: 'Излучает болезнетворное свечение (высокие сорта могут отравлять при попадании).',
  siccatite: 'Жар или холод по выбору при ковке (+1 урона огнём/холодом на высоких сортах).',
  noqual: 'Защита и спасброски против магии.',
  'sovereign-steel': 'Холодное железо + ноквал; защита от магии.',
  sisterstone: 'Свойства для разрушения и преодоления прочности.',
};

const CRIT_SPEC_FALLBACKS: Record<string, string> = {
  knife: '<p>Цель получает @Damage[1d6[persistent,bleed]]. Вы получаете бонус предмета к этому урону кровотечением, равный бонусу предмета этого оружия к броскам атаки.</p>',
  crossbow: '<p>Цель получает @Damage[(1d8 + @item.system.runes.potency)[persistent,bleed]]. Вы получаете бонус предмета к этому урону кровотечением, равный бонусу предмета этого оружия к броскам атаки.</p>',
  dart: '<p>Цель получает @Damage[1d6[persistent,bleed]]. Вы получаете бонус предмета к этому урону кровотечением, равный бонусу предмета этого оружия к броскам атаки.</p>',
  pick: '<p>Оружие пробивает цель насквозь: вы наносите дополнительный урон, равный 2 за каждую кость урона оружия.</p>',
};

const EFFECT_SELECTOR_LABELS: Record<string, string> = {
  all: 'все проверки и КБ',
  ac: 'КБ',
  attack: 'атаки',
  'attack-roll': 'броски атаки',
  damage: 'урон',
  'strike-damage': 'урон ударов',
  perception: 'Восприятие',
  'saving-throw': 'спасброски',
  fortitude: 'Стойкость',
  reflex: 'Рефлекс',
  will: 'Воля',
  'skill-check': 'проверки навыков',
  speed: 'скорость',
  'land-speed': 'скорость',
  initiative: 'инициатива',
};

const EFFECT_BONUS_TYPES: Record<string, string> = {
  circumstance: 'обстоятельство',
  status: 'состояние',
  item: 'предмет',
};

function effectRuleFacts(rules: Json[], glossary: Glossary): (Fact | null)[] {
  const mods: string[] = [];
  const grants: string[] = [];
  for (const rule of rules) {
    if (rule['key'] === 'FlatModifier') {
      const value = num(rule['value']);
      if (value === null || value === 0) continue;
      const selector = String(rule['selector'] ?? 'all');
      const target = EFFECT_SELECTOR_LABELS[selector] ?? glossary.check(selector);
      const type = String(rule['type'] ?? 'untyped');
      const typeLabel = EFFECT_BONUS_TYPES[type] ?? '';
      mods.push(`${signed(value)} к ${target}${typeLabel ? ` (${typeLabel})` : ''}`);
    } else if (rule['key'] === 'GrantItem' && text(rule['uuid'])) {
      grants.push(`@UUID[${String(rule['uuid'])}]`);
    }
  }
  return [
    fact('Модификаторы', mods.length ? mods.join('; ') : null),
    fact('Выдаёт', grants.length ? grants.join(', ') : null),
  ];
}

function equipmentCard(card: CardView, meta: CardMeta, system: Json, glossary: Glossary, extra: Json = {}, fctx?: FormulaContext): void {
  card.subtitle = `${glossary.itemType(meta.type)}${meta.level === null ? '' : ` ${meta.level}`}`;
  const price = glossary.price(get(system, 'price.value'));
  const per = num(get(system, 'price.per'));
  const usage = text(get(system, 'usage.value'));
  const hp = num(get(system, 'hp.max'));
  const runes = strings(extra['runes']);
  const matSlug = text(extra['materialType']) ?? text(get(system, 'material.type'));
  const matNote = matSlug ? MATERIAL_NOTES[matSlug] ?? null : null;
  const rows: (Fact | null)[] = [
    fact('Руны', runes.length ? runes.join(', ') : null),
    fact('Материал', text(extra['material'])),
    fact('Свойство материала', matNote),
    fact('Цена', price ? (per && per > 1 ? `${price} за ${per} шт.` : price) : null),
    fact('Масса', glossary.bulk(get(system, 'bulk.value'))),
    fact('Использование', usage && glossary.usage(usage)),
  ];
  if (meta.type === 'weapon') {
    const dice = num(get(system, 'damage.dice'));
    const die = text(get(system, 'damage.die'));
    const damageType = text(get(system, 'damage.damageType'));
    rows.push(
      fact('Категория', text(system['category']) && glossary.weaponCategory(String(system['category']))),
      fact('Группа', text(system['group']) && glossary.weaponGroup(String(system['group']))),
      fact('Урон', dice && die ? `${dice}${die} ${damageType ? glossary.damageType(damageType) : ''}`.trim() : null),
      fact('Дистанция', feet(system['range'])),
      fact('Перезарядка', text(get(system, 'reload.value')) && get(system, 'reload.value') !== '-' ? String(get(system, 'reload.value')) : null),
    );
  } else if (meta.type === 'armor') {
    rows.push(
      fact('Категория', text(system['category']) && glossary.armorCategory(String(system['category']))),
      fact('Группа', text(system['group']) && glossary.armorGroup(String(system['group']))),
      fact('Бонус КБ', numSigned(system['acBonus'])),
      fact('Предел Ловкости', numSigned(system['dexCap'])),
      fact('Штраф проверок', nonZero(system['checkPenalty'])),
      fact('Штраф скорости', num(system['speedPenalty']) ? `${system['speedPenalty'] as number} фт` : null),
      fact('Сила', num(system['strength']) === null ? null : numSigned(system['strength'])),
    );
  } else if (meta.type === 'shield') {
    rows.push(
      fact('Бонус КБ', numSigned(system['acBonus'])),
      fact('Твёрдость', num(system['hardness'])),
      fact('Очки здоровья', hp ? `${hp} (порог поломки ${Math.floor(hp / 2)})` : null),
      fact('Штраф скорости', num(system['speedPenalty']) ? `${system['speedPenalty'] as number} фт` : null),
    );
  } else if (meta.type === 'consumable') {
    const uses = num(get(system, 'uses.max'));
    const spellDoc = obj(system['spell']);
    const spellUuid = text(get(spellDoc, '_stats.compendiumSource')) ?? text(get(spellDoc, 'flags.core.sourceId'));
    const spellRank = num(get(spellDoc, 'system.location.heightenedLevel')) ?? num(get(spellDoc, 'system.level.value'));
    const spellName = text(spellDoc['name']);
    if (spellUuid && spellName && spellRank !== null) {
      card.embeddedSpell = { uuid: spellUuid, name: spellName, rank: spellRank };
    }
    rows.push(
      fact('Вид', text(system['category']) && glossary.t(`PF2E.Item.Consumable.Category.${String(system['category'])}`, humanize(String(system['category'])))),
      fact('Использований', uses && uses > 1 ? uses : null),
      card.embeddedSpell ? fact('Заклинание', `@UUID[${card.embeddedSpell.uuid}]{${card.embeddedSpell.name}} (${card.embeddedSpell.rank} ранг)`) : null,
    );
  }
  facts(card, null, rows);
  description(card, system, fctx);
  if (meta.type === 'weapon') {
    const group = text(system['group']);
    if (group) {
      const potency = num(get(system, 'runes.potency')) ?? 0;
      let specHtml = glossary.t(`PF2E.Item.Weapon.CriticalSpecialization.${group}`, '') || CRIT_SPEC_FALLBACKS[group] || '';
      if (specHtml) {
        specHtml = specHtml
          .replace(/\s*\+\s*@item\.system\.runes\.potency/g, potency > 0 ? ` + ${potency}` : '')
          .replace(/@item\.system\.runes\.potency/g, String(potency));
        card.blocks.push({
          type: 'html',
          title: `Критическая специализация (${glossary.weaponGroup(group)})`,
          html: `${specHtml}<p><em>Действует, если у персонажа есть доступ к критической специализации этого оружия.</em></p>`,
        });
      }
    }
  }
}

// --- Существо -------------------------------------------------------------------------------------

function creatureCard(card: CardView, doc: Json, system: Json, glossary: Glossary, fctx?: FormulaContext): void {
  const items = list(doc['items']);
  const attributes = obj(system['attributes']);
  const details = obj(system['details']);
  const perception = obj(system['perception']);

  const senses = list(perception['senses']).map((sense) => {
    const range = num(sense['range']);
    return glossary.sense(String(sense['type'])) + (range ? ` ${range} фт` : '');
  });
  const skills = [
    ...Object.entries(obj(system['skills'])).map(([slug, value]) => skillText(glossary.skill(slug), obj(value))),
    ...items.filter((item) => item['type'] === 'lore').map((item) => `${String(item['name'])} ${signedNum(get(item, 'system.mod.value'))}`),
  ];
  const gear = items
    .filter((item) => PHYSICAL.has(String(item['type'])))
    .map((item) => {
      const quantity = num(get(item, 'system.quantity')) ?? 1;
      return String(item['name']) + (quantity > 1 ? ` (${quantity})` : '');
    });
  const saves = ['fortitude', 'reflex', 'will']
    .filter((save) => num(get(system, `saves.${save}.value`)) !== null)
    .map((save) => {
      const detail = text(get(system, `saves.${save}.saveDetail`));
      return `${glossary.save(save)} ${signedNum(get(system, `saves.${save}.value`))}${detail ? ` (${detail})` : ''}`;
    });
  const speeds = [
    feet(get(attributes, 'speed.value')),
    ...list(get(attributes, 'speed.otherSpeeds')).map((speed) => `${glossary.speedType(String(speed['type']))} ${feet(speed['value']) ?? ''}`.trim()),
    text(get(attributes, 'speed.details')),
  ];

  facts(card, null, [
    fact('Восприятие', join('; ', [signedNum(perception['mod']), ...senses, text(perception['details'])])),
    fact('Языки', join('; ', [strings(get(details, 'languages.value')).map((slug) => glossary.language(slug)).join(', '), text(get(details, 'languages.details'))])),
    fact('Навыки', skills.join(', ')),
    fact('Атрибуты', ABILITIES.filter((slug) => num(get(system, `abilities.${slug}.mod`)) !== null).map((slug) => `${glossary.ability(slug)} ${signedNum(get(system, `abilities.${slug}.mod`))}`).join(', ')),
    fact('Предметы', gear.join(', ')),
  ]);
  entries(card, null, abilityEntries(items, 'interaction', glossary, fctx));
  facts(card, null, [
    fact('КБ', join(' ', [num(get(attributes, 'ac.value')), wrap(text(get(attributes, 'ac.details')))])),
    fact('Спасброски', join('; ', [saves.join(', '), text(get(attributes, 'allSaves.value'))])),
    fact('Очки здоровья', join(' ', [num(get(attributes, 'hp.max')) ?? num(get(attributes, 'hp.value')), wrap(text(get(attributes, 'hp.details')))])),
    fact('Твёрдость', num(attributes['hardness'])),
    fact('Иммунитеты', iwr(attributes['immunities'], glossary)),
    fact('Слабости', iwr(attributes['weaknesses'], glossary)),
    fact('Сопротивления', iwr(attributes['resistances'], glossary)),
  ]);
  entries(card, null, abilityEntries(items, 'defensive', glossary, fctx));
  facts(card, null, [fact('Скорость', join('; ', speeds))]);
  entries(card, 'Атаки', strikeEntries(items, glossary));
  entries(card, 'Заклинания', spellcastingEntries(items, glossary));
  entries(card, 'Действия', abilityEntries(items, 'offensive', glossary, fctx));

  htmlBlock(card, 'Описание', join('', [text(details['blurb']) && `<p><em>${String(details['blurb'])}</em></p>`, text(details['publicNotes'])]));
  htmlBlock(card, 'Заметки Ведущего', text(details['privateNotes']));
}

function skillText(label: string, skill: Json): string {
  const note = text(skill['note']);
  const special = list(skill['special']).map((item) => `${signedNum(item['base'])} ${String(item['label'] ?? '')}`.trim());
  return `${label} ${signedNum(skill['base'])}${note || special.length ? ` (${[note, ...special].filter(Boolean).join(', ')})` : ''}`;
}

/** Способности существа одной группы: особенности (interaction), защитные, атакующие. Без группы — к атакующим. */
function abilityEntries(items: Json[], group: 'interaction' | 'defensive' | 'offensive', glossary: Glossary, fctx?: FormulaContext): CardEntry[] {
  return items
    .filter((item) => item['type'] === 'action' && ((text(get(item, 'system.category')) ?? 'offensive') === group || (group === 'offensive' && !['interaction', 'defensive'].includes(String(get(item, 'system.category'))))))
    .map((item) => {
      const traitSlugs = strings(get(item, 'system.traits.value'));
      const rawHtml = text(get(item, 'system.description.value'));
      const localizedHtml = rawHtml ? expandLocalizeTags(rawHtml, (k) => glossary.t(k) || undefined) : rawHtml;
      const itemRank = num(get(item, 'system.location.heightenedLevel')) ?? num(get(item, 'system.level.value')) ?? null;
      const itemFctx = fctx ? (itemRank ? { ...fctx, rank: itemRank, itemLevel: itemRank } : fctx) : undefined;
      const html = localizedHtml && itemFctx ? resolveActorFormulas(localizedHtml, itemFctx) : localizedHtml;
      const affliction = html ? parseAfflictionFromHtml(String(item['name']), null, [html], traitSlugs, text(get(item, '_stats.compendiumSource'))) : null;
      return {
        name: String(item['name']),
        glyph: actionGlyph(obj(item['system'])),
        traits: traitSlugs.map((slug) => glossary.trait(slug)),
        line: null,
        html,
        ...(affliction ? { affliction } : {}),
      };
    });
}

function strikeEntries(items: Json[], glossary: Glossary): CardEntry[] {
  // Название эффекта атаки («плюс Хватание») ищем среди способностей того же существа.
  const abilityNames = new Map<string, string>();
  for (const item of items) {
    if (item['type'] !== 'action') continue;
    const name = String(item['name']);
    const slug = text(get(item, 'system.slug'));
    if (slug) abilityNames.set(slug, name);
  }
  return items
    .filter((item) => item['type'] === 'melee')
    .map((item) => {
      const system = obj(item['system']);
      const traits = strings(get(system, 'traits.value'));
      const ranged = system['range'] != null || traits.some((trait) => trait.startsWith('range-') || trait.startsWith('thrown'));
      const damage = Object.values(obj(system['damageRolls'])).map((roll) => {
        const part = obj(roll);
        const kind = text(part['damageType']);
        const category = text(part['category']);
        return `${String(part['damage'] ?? '')} ${category === 'persistent' ? 'продолжительный ' : ''}${kind ? glossary.damageType(kind) : ''}`.trim();
      });
      const effects = strings(get(system, 'attackEffects.value')).map((slug) => abilityNames.get(slug) ?? humanize(slug));
      return {
        name: `${ranged ? 'Дальний бой' : 'Ближний бой'}: ${String(item['name'])}`,
        glyph: '1',
        traits: traits.map((slug) => glossary.trait(slug)),
        line: join(', ', [signedNum(get(system, 'bonus.value')), damage.length || effects.length ? `урон ${[...damage, ...effects].join(' плюс ')}` : null]),
        html: text(get(system, 'description.value')),
      };
    });
}

function spellcastingEntries(items: Json[], glossary: Glossary): CardEntry[] {
  return items
    .filter((item) => item['type'] === 'spellcastingEntry')
    .map((entry) => {
      const system = obj(entry['system']);
      const spells = items.filter((item) => item['type'] === 'spell' && get(item, 'system.location.value') === entry['_id']);
      // Сколько раз заклинание подготовлено: считаем по ячейкам.
      const prepared = new Map<string, number>();
      for (const slot of Object.values(obj(system['slots']))) {
        for (const cell of list(obj(slot)['prepared'])) {
          const id = text(cell['id']);
          if (id) prepared.set(id, (prepared.get(id) ?? 0) + 1);
        }
      }
      const byRank = new Map<number, string[]>();
      for (const spell of spells) {
        const cantrip = strings(get(spell, 'system.traits.value')).includes('cantrip');
        const rank = cantrip ? 0 : (num(get(spell, 'system.location.heightenedLevel')) ?? num(get(spell, 'system.level.value')) ?? 1);
        const source = text(get(spell, '_stats.compendiumSource'));
        const count = prepared.get(String(spell['_id'])) ?? 1;
        const name = String(spell['name']);
        const label = (source?.startsWith('Compendium.') ? `@UUID[${source}]{${name}}` : name) + (count > 1 ? ` (×${count})` : '');
        byRank.set(rank, [...(byRank.get(rank) ?? []), label]);
      }
      const lines = [...byRank.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([rank, names]) => `<p><strong>${rank === 0 ? 'Чары' : `${rank}-й ранг`}:</strong> ${names.join(', ')}</p>`);
      const dc = num(get(system, 'spelldc.dc'));
      const attack = num(get(system, 'spelldc.value'));
      const tradition = text(get(system, 'tradition.value'));
      return {
        name: String(entry['name']),
        glyph: null,
        traits: tradition ? [{ slug: tradition, label: glossary.tradition(tradition), description: null }] : [],
        line: join(', ', [dc ? `КС ${dc}` : null, attack ? `атака ${signed(attack)}` : null]),
        html: lines.join('') || null,
      };
    });
}

function iwr(value: unknown, glossary: Glossary): string {
  return list(value)
    .map((item) => {
      const amount = num(item['value']);
      const exceptions = strings(item['exceptions']).map((slug) => glossary.iwr(slug));
      return `${glossary.iwr(String(item['type']))}${amount === null ? '' : ` ${amount}`}${exceptions.length ? ` (кроме: ${exceptions.join(', ')})` : ''}`;
    })
    .join(', ');
}

function characterCard(card: CardView, doc: Json, system: Json, glossary: Glossary): void {
  const items = list(doc['items']);
  const named = (type: string): string => items.filter((item) => item['type'] === type).map((item) => String(item['name'])).join(', ');
  facts(card, null, [
    fact('Родословная', join(', ', [named('ancestry'), named('heritage')])),
    fact('Предыстория', named('background')),
    fact('Класс', named('class')),
    fact('Божество', named('deity')),
    fact('Черты и особенности', items.filter((item) => item['type'] === 'feat').length || null),
    fact('Заклинания', items.filter((item) => item['type'] === 'spell').length || null),
    fact('Предметы', items.filter((item) => PHYSICAL.has(String(item['type']))).map((item) => String(item['name'])).join(', ')),
  ]);
  htmlBlock(card, 'Описание', join('', [text(get(system, 'details.biography.appearance')), text(get(system, 'details.biography.backstory'))]));
  htmlBlock(card, null, '<p><em>Это готовый персонаж. Чтобы открыть полный лист с числами, добавьте его в кампанию.</em></p>');
  void glossary;
}

// --- Ловушка и транспорт --------------------------------------------------------------------------

function hazardCard(card: CardView, doc: Json, system: Json, glossary: Glossary, fctx?: FormulaContext): void {
  const attributes = obj(system['attributes']);
  const details = obj(system['details']);
  const complex = details['isComplex'] === true;
  const stealth = num(get(attributes, 'stealth.value'));
  const hp = num(get(attributes, 'hp.max'));
  card.subtitle = `${complex ? 'Сложная ловушка' : 'Ловушка'} ${level(num(get(details, 'level.value')) ?? 0)}`;
  const saves = ['fortitude', 'reflex', 'will']
    .filter((save) => num(get(system, `saves.${save}.value`)))
    .map((save) => `${glossary.save(save)} ${signedNum(get(system, `saves.${save}.value`))}`);

  facts(card, null, [
    fact('Скрытность', stealth === null ? null : join(' ', [complex ? signed(stealth) : `КС ${stealth + 10}`, text(get(attributes, 'stealth.details'))])),
    fact('Описание', text(details['description'])),
    fact('Отключение', text(details['disable'])),
    fact('КБ', num(get(attributes, 'ac.value')) || null),
    fact('Спасброски', saves.join(', ')),
    fact('Твёрдость', num(attributes['hardness']) || null),
    fact('Очки здоровья', hp ? `${hp} (порог поломки ${Math.floor(hp / 2)})` : null),
    fact('Иммунитеты', iwr(attributes['immunities'], glossary)),
    fact('Слабости', iwr(attributes['weaknesses'], glossary)),
    fact('Сопротивления', iwr(attributes['resistances'], glossary)),
  ]);
  const items = list(doc['items']);
  const loc = (k: string): string | undefined => glossary.t(k) || undefined;
  const prepHtml = (raw: string | null): string | null => {
    if (!raw) return null;
    const expanded = expandLocalizeTags(raw, loc);
    return fctx ? resolveActorFormulas(expanded, fctx) : expanded;
  };
  entries(card, null, [...abilityEntries(items, 'interaction', glossary, fctx), ...abilityEntries(items, 'defensive', glossary, fctx), ...abilityEntries(items, 'offensive', glossary, fctx)]);
  entries(card, 'Атаки', strikeEntries(items, glossary));
  htmlBlock(card, 'Рутина', prepHtml(text(details['routine'])));
  htmlBlock(card, 'Сброс', prepHtml(text(details['reset'])));
}

function vehicleCard(card: CardView, system: Json, glossary: Glossary): void {
  const details = obj(system['details']);
  const attributes = obj(system['attributes']);
  const hp = num(get(attributes, 'hp.max'));
  facts(card, null, [
    fact('Цена', num(get(details, 'price')) ? `${get(details, 'price') as number} зм` : text(get(details, 'price'))),
    fact('Экипаж', text(details['crew'])),
    fact('Пассажиры', text(details['passengers'])),
    fact('Проверка управления', text(details['pilotingCheck'])),
    fact('Скорость', text(details['speed'])),
    fact('КБ', num(get(attributes, 'ac.value'))),
    fact('Стойкость', signedNum(get(system, 'saves.fortitude.value'))),
    fact('Твёрдость', num(attributes['hardness'])),
    fact('Очки здоровья', hp ? `${hp} (порог поломки ${Math.floor(hp / 2)})` : null),
    fact('Иммунитеты', iwr(attributes['immunities'], glossary)),
  ]);
  htmlBlock(card, null, text(details['description']));
}

function deityCard(card: CardView, system: Json, glossary: Glossary): void {
  const spells = Object.entries(obj(system['spells']))
    .filter(([, uuid]) => typeof uuid === 'string')
    .map(([rank, uuid]) => `${rank}-й: @UUID[${String(uuid)}]`);
  const sanctification = strings(get(system, 'sanctification.what')).map((slug) => glossary.trait(slug).label.toLowerCase());
  facts(card, null, [
    fact('Освящение', sanctification.length ? `${get(system, 'sanctification.modal') === 'must' ? 'обязательно' : 'можно'}: ${sanctification.join(' или ')}` : null),
    fact('Атрибуты', strings(system['attribute']).map((slug) => glossary.abilityFull(slug)).join(' или ')),
    fact('Сакральный источник', strings(system['font']).map((slug) => (slug === 'heal' ? 'исцеление' : 'нанесение ран')).join(' или ')),
    fact('Навык', strings(system['skill']).map((slug) => glossary.skill(slug)).join(', ')),
    fact('Избранное оружие', strings(system['weapons']).map((slug) => glossary.t(`PF2E.Weapon.Base.${slug}`, humanize(slug))).join(', ')),
    fact('Домены', strings(get(system, 'domains.primary')).map((slug) => glossary.t(`PF2E.Item.Deity.Domain.${humanizeKey(slug)}.Label`, humanize(slug))).join(', ')),
    fact('Доп. домены', strings(get(system, 'domains.alternate')).map((slug) => glossary.t(`PF2E.Item.Deity.Domain.${humanizeKey(slug)}.Label`, humanize(slug))).join(', ')),
    fact('Заклинания', spells.join(', ')),
  ]);
  description(card, system);
}

// --- Общие части ----------------------------------------------------------------------------------

function buildFormulaContext(meta: CardMeta, system: Json, baseItemLevel: number): FormulaContext {
  const itemDamageDice = num(get(system, 'damage.dice'));
  const itemDamageType = text(get(system, 'damage.damageType'));
  const badgeVal = num(get(system, 'badge.value'));
  if (meta.formulaContext) {
    const level = meta.kind === 'feat' ? Math.max(baseItemLevel, meta.formulaContext.level) : meta.formulaContext.level;
    return {
      ...meta.formulaContext,
      level: Math.max(1, level),
      itemLevel: meta.formulaContext.itemLevel ?? baseItemLevel,
      badgeValue: meta.formulaContext.badgeValue ?? badgeVal,
      itemDamageDice: meta.formulaContext.itemDamageDice ?? itemDamageDice,
      itemDamageType: meta.formulaContext.itemDamageType ?? itemDamageType,
    };
  }
  return {
    level: Math.max(1, baseItemLevel),
    fromActor: false,
    itemLevel: Math.max(1, baseItemLevel),
    badgeValue: badgeVal,
    itemDamageDice,
    itemDamageType,
  };
}

function description(card: CardView, system: Json, fctx?: FormulaContext, glossary?: Glossary): void {
  const raw = text(get(system, 'description.value'));
  const localized = raw && glossary ? expandLocalizeTags(raw, (k) => glossary.t(k) || undefined) : raw;
  const html = localized && fctx ? resolveActorFormulas(localized, fctx) : localized;
  htmlBlock(card, null, html);
  htmlBlock(card, 'Заметки Ведущего', text(get(system, 'description.gm')));
}

function featOrActionDescription(card: CardView, system: Json, fctx: FormulaContext, baseItemLevel: number, glossary?: Glossary): void {
  const raw = text(get(system, 'description.value'));
  if (!raw) {
    htmlBlock(card, 'Заметки Ведущего', text(get(system, 'description.gm')));
    return;
  }
  const localized = glossary ? expandLocalizeTags(raw, (k) => glossary.t(k) || undefined) : raw;
  const resolved = resolveActorFormulas(localized, fctx);
  const parts = splitLevelScaling(resolved);
  htmlBlock(card, null, parts.before || null);
  if (parts.rows.length) {
    const state = fctx.fromActor ? levelScalingState(parts.rows, fctx.level, baseItemLevel) : null;
    card.blocks.push({
      type: 'heighten',
      title: 'Уровень',
      unit: 'level',
      rank: fctx.fromActor ? fctx.level : null,
      applied: state ? state.applied : null,
      summary: state?.summary ?? null,
      rows: parts.rows.map((row, index) => ({ label: row.label, html: row.html, active: state?.rows[index]?.active ?? false })),
    });
  }
  htmlBlock(card, null, parts.after || null);
  htmlBlock(card, 'Заметки Ведущего', text(get(system, 'description.gm')));
}

function actionFact(system: Json, glossary: Glossary): Fact | null {
  const type = text(get(system, 'actionType.value'));
  if (!type || type === 'passive') return null;
  const glyph = actionGlyph(system);
  return { label: 'Действие', value: type === 'action' ? '' : glossary.actionType(type).toLowerCase(), glyph };
}

/** Значок действий: 1, 2, 3, R (реакция), F (свободное). Пассивное — без значка. */
function actionGlyph(system: Json): string | null {
  const type = text(get(system, 'actionType.value'));
  if (type === 'reaction') return 'R';
  if (type === 'free') return 'F';
  if (type === 'action') return String(num(get(system, 'actions.value')) ?? 1);
  return null;
}

function prerequisites(system: Json): string {
  return list(get(system, 'prerequisites.value'))
    .map((item) => text(item['value']) ?? '')
    .filter(Boolean)
    .join('; ');
}

function frequency(system: Json): string | null {
  const max = num(get(system, 'frequency.max'));
  const per = text(get(system, 'frequency.per'));
  if (!max || !per) return null;
  const periods: Record<string, string> = { turn: 'ход', round: 'раунд', PT1M: 'минуту', PT10M: '10 минут', PT1H: 'час', PT24H: '24 часа', day: 'день', P1W: 'неделю', P1M: 'месяц', P1Y: 'год' };
  return `${max} раз в ${periods[per] ?? per}`;
}

function effectDuration(system: Json): string | null {
  const unit = text(get(system, 'duration.unit'));
  const value = num(get(system, 'duration.value'));
  if (!unit || unit === 'unlimited') return unit === 'unlimited' ? 'без ограничения' : null;
  if (unit !== 'encounter' && (value === null || value <= 0)) return null;
  if (unit === 'encounter') return 'до конца боя';
  const units: Record<string, string> = { rounds: 'раунд.', minutes: 'мин.', hours: 'ч.', days: 'дн.' };
  return `${value ?? ''} ${units[unit] ?? unit}${get(system, 'duration.sustained') === true ? ', поддерживаемое' : ''}`.trim();
}

/** Повышения атрибутов: шесть вариантов на выбор — это «свободное». */
function boosts(value: unknown, glossary: Glossary): string {
  return Object.values(obj(value))
    .map((slot) => strings(obj(slot)['value']))
    .filter((options) => options.length > 0)
    .map((options) => (options.length >= 6 ? 'свободное' : options.map((slug) => glossary.abilityFull(slug)).join(' или ')))
    .join(', ');
}

/** Что запись выдаёт (особенности класса, черта предыстории) — ссылками. */
function grantedItems(system: Json): string {
  return Object.values(obj(system['items']))
    .map((item) => obj(item))
    .sort((a, b) => (num(a['level']) ?? 0) - (num(b['level']) ?? 0))
    // Без подписи: название подставится из самой записи, уже по-русски.
    .map((item) => (text(item['uuid']) ? `@UUID[${String(item['uuid'])}]` : String(item['name'] ?? '')))
    .join(', ');
}

function facts(card: CardView, title: string | null, rows: (Fact | null)[]): void {
  const present = rows.filter((row): row is Fact => row !== null);
  if (present.length) card.blocks.push({ type: 'facts', title, facts: present });
}

function entries(card: CardView, title: string | null, rows: CardEntry[]): void {
  if (rows.length) card.blocks.push({ type: 'entries', title, entries: rows });
}

function htmlBlock(card: CardView, title: string | null, html: string | null): void {
  if (html) card.blocks.push({ type: 'html', title, html });
}

/** Строка карточки; пустое значение — строки нет. */
function fact(label: string, value: string | number | null | undefined | false): Fact | null {
  if (value === null || value === undefined || value === false || value === '') return null;
  return { label, value: String(value) };
}

function level(value: number): string {
  return value < 0 ? `−${Math.abs(value)}` : String(value);
}

function feet(value: unknown): string | null {
  const parsed = num(value);
  return parsed === null ? null : `${parsed} фт`;
}

function join(separator: string, parts: (string | number | null | undefined | false)[]): string {
  return parts.filter((part) => part !== null && part !== undefined && part !== false && part !== '').join(separator);
}

function wrap(value: string | null): string | null {
  return value ? `(${value})` : null;
}

function humanizeKey(slug: string): string {
  return slug
    .split('-')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : ''))
    .join('');
}

function isObj(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function obj(value: unknown): Json {
  return isObj(value) ? value : {};
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObj) : [];
}

function get(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const key of path.split('.')) {
    if (!isObj(current)) return undefined;
    current = current[key];
  }
  return current;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numSigned(value: unknown): string | null {
  const parsed = num(value);
  return parsed === null ? null : signed(parsed);
}

function signedNum(value: unknown): string {
  return signed(num(value) ?? 0);
}

function nonZero(value: unknown): string | null {
  const parsed = num(value);
  return parsed ? signed(parsed) : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}

/** Неопознан ли документ по данным PF2e (`system.identification.status === 'unidentified'`). */
export function isUnidentifiedDoc(doc: Json): boolean {
  return get(doc, 'system.identification.status') === 'unidentified';
}

/** Безопасная карточка неопознанного предмета без настоящего названия, признаков, цены, рун и заклинаний. */
export function unidentifiedCard(doc: Json, uuid: string): CardView {
  const system = obj(doc['system']);
  const unid = obj(get(system, 'identification.unidentified'));
  const name = text(unid['name']) ?? 'Неопознанный предмет';
  const img = text(unid['img']) ?? text(doc['img']);
  const html =
    text(get(unid, 'data.description.value')) ??
    '<p>Свойства этого предмета пока неизвестны. Чтобы узнать их, требуется «Опознать магию» или «Опознать алхимию».</p>';
  return {
    uuid,
    kind: 'equipment',
    type: String(doc['type'] ?? 'equipment'),
    name,
    nameEn: '',
    subtitle: 'Неопознанный предмет',
    img,
    rarity: null,
    traits: [],
    source: null,
    remaster: false,
    translated: 2,
    blocks: [{ type: 'html', title: null, html }],
  };
}

/** Усиление заклинания библиотеки до заданного ранга (например, из свитка 5 ранга). */
export function spellHeightenMeta(doc: Json, rank: number | null | undefined): CardMeta['heightened'] {
  if (typeof rank !== 'number' || !Number.isFinite(rank) || rank <= 0) return null;
  const system = obj(doc['system']);
  const baseRank = num(get(system, 'level.value')) ?? 1;
  const castRank = Math.max(baseRank, Math.min(10, Math.trunc(rank)));
  const heightening = obj(system['heightening']);
  const hType = text(heightening['type']);

  let baseDamage = obj(system['damage']);
  let overrides: NonNullable<CardMeta['heightened']>['overrides'] = null;

  if (hType === 'fixed') {
    const levels = obj(heightening['levels']);
    const applicable = Object.keys(levels)
      .map(Number)
      .filter((lvl) => Number.isFinite(lvl) && lvl <= castRank)
      .sort((a, b) => a - b);
    for (const lvl of applicable) {
      const entry = obj(levels[String(lvl)]);
      if (isObj(entry['damage'])) baseDamage = { ...baseDamage, ...obj(entry['damage']) };
      if (isObj(entry['area'])) overrides = { ...(overrides ?? {}), area: obj(entry['area']) as { type?: string | null; value?: number | null; details?: string | null } };
      if (isObj(entry['range']) && text(obj(entry['range'])['value'])) overrides = { ...(overrides ?? {}), range: text(obj(entry['range'])['value']) };
      if (isObj(entry['duration']) && text(obj(entry['duration'])['value'])) overrides = { ...(overrides ?? {}), duration: text(obj(entry['duration'])['value']) };
      if (isObj(entry['target']) && text(obj(entry['target'])['value'])) overrides = { ...(overrides ?? {}), target: text(obj(entry['target'])['value']) };
    }
  }

  const interval = num(heightening['interval']);
  const times = hType === 'interval' && interval && interval > 0 ? Math.floor((castRank - baseRank) / interval) : 0;
  const areaStep = num(heightening['area']);
  if (times > 0 && areaStep && areaStep > 0) {
    const baseArea = obj(system['area']);
    const baseAreaVal = num(baseArea['value']);
    if (baseAreaVal !== null) {
      overrides = {
        ...(overrides ?? {}),
        area: {
          type: text(baseArea['type']),
          value: baseAreaVal + areaStep * times,
          details: text(baseArea['details']),
        },
      };
    }
  }

  const hDamage = obj(heightening['damage']);
  const damage: { formula: string; type: string }[] = [];
  for (const [id, entry] of Object.entries(baseDamage)) {
    if (!isObj(entry)) continue;
    let formula = String(entry['formula'] ?? '');
    const add = times > 0 ? text(hDamage[id]) : null;
    if (add && add !== '0') {
      formula = addHeightenFormula(formula, add, times);
    }
    damage.push({ formula, type: String(entry['type'] ?? '') });
  }
  return { rank: castRank, baseRank, damage, ...(overrides ? { overrides } : {}) };
}
