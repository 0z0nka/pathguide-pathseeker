import { applyPatch, buildCard, cardTexts, Glossary, inlineLabels, isUnidentifiedDoc, parseUuid, spellHeightenMeta, tokenizeInline, unidentifiedCard, type CardView, type FormulaContext, type SqlReader, type TraitInfo } from '@lodge/data';
import type { PhoneCard, PhoneLinkTarget } from '@lodge/sync';
import { log } from './diagnostics';
import { onRulesDbReplaced, openRulesDb } from './rules-db';

/**
 * Карточки для своих персонажей: описания собираются на самом телефоне, без ноутбука.
 * Читают базу правил тем же прямым путём, что и движок правил (rules-db.ts), — поэтому работают
 * и на телефоне, и в браузере при разработке.
 */
type Json = Record<string, unknown>;

let reader: SqlReader | null = null;
let glossary: Glossary | null = null;
let strings: Map<string, string> | null = null;
let traitSlugs: string[] = [];
let labels: ReturnType<typeof inlineLabels> | null = null;

const db = (): SqlReader => (reader ??= openRulesDb());

function words(): Glossary {
  if (glossary) return glossary;
  const words = new Map((db().prepare('SELECT key, en, ru FROM strings').all() as { key: string; en: string; ru: string | null }[]).map((row) => [row.key, row.ru ?? row.en]));
  const traits = new Map((db().prepare('SELECT slug, label, description FROM traits').all() as unknown as TraitInfo[]).map((row) => [row.slug, row]));
  strings = words;
  traitSlugs = [...traits.keys()];
  glossary = new Glossary({ string: (key) => words.get(key), trait: (slug) => traits.get(slug) });
  return glossary;
}

/**
 * Подписи вставок (типы урона, проверки, признаки) без Ложи — для своих персонажей без связи.
 * Подключён к Ложе — подписи приходят от неё; эти нужны, когда их нет («3d4 продолжительный огонь», а не «persistent fire»).
 */
export function localLabels(): ReturnType<typeof inlineLabels> | null {
  if (labels) return labels;
  try {
    const dictionary = words();
    labels = inlineLabels(strings ?? new Map(), dictionary, traitSlugs);
  } catch (error) {
    log.add('warn', `Подписи для текстов без Ложи не собраны: ${(error as Error).message}`);
    return null;
  }
  return labels;
}

/** База правил заменена (обновление с ноутбука): словарь читаем заново. */
export function forgetLocalCards(): void {
  glossary = null;
  labels = null;
}
onRulesDbReplaced(forgetLocalCards);

function resolve(reference: string): PhoneLinkTarget | null {
  const parsed = parseUuid(reference);
  if (!parsed) return null;
  const row = db().prepare('SELECT uuid, name, kind FROM documents WHERE pack = ? AND (doc_id = ? OR name_en = ?) LIMIT 1').get(parsed.pack, parsed.key, parsed.key) as { uuid: string; name: string; kind: string } | undefined;
  return row ? { ...row, page: null } : null;
}

/** Куда ведут ссылки из текстов: как записана в тексте → запись библиотеки (null — такой нет). */
export function localLinks(texts: string[]): Record<string, PhoneLinkTarget | null> {
  const links: Record<string, PhoneLinkTarget | null> = {};
  for (const text of texts) {
    if (!text || !text.includes('@')) continue;
    for (const token of tokenizeInline(text)) if (token.type === 'link' && !(token.uuid in links)) links[token.uuid] = resolve(token.uuid);
  }
  return links;
}

/** Вставки «@Localize[…]» в текстах заменяются строками перевода. */
function expandLocalize(value: unknown, dictionary: Glossary): unknown {
  if (typeof value === 'string') return value.includes('@Localize[') ? value.replace(/@Localize\[([^\]]+)\]/g, (_, key: string) => dictionary.t(key.trim())) : value;
  if (Array.isArray(value)) return value.map((item) => expandLocalize(item, dictionary));
  if (typeof value === 'object' && value !== null) {
    const result: Json = {};
    for (const [key, item] of Object.entries(value)) result[key] = expandLocalize(item, dictionary);
    return result;
  }
  return value;
}

/** Карточка записи библиотеки по ссылке. */
export function localCard(reference: string, rank: number | null = null): PhoneCard | null {
  try {
    const target = resolve(reference);
    if (!target) return null;
    const row = db()
      .prepare(
        `SELECT d.uuid, d.kind, d.type, d.name_en AS nameEn, d.level, d.rarity, d.category, d.img, d.remaster, d.translated, d.data, d.ru, s.title AS source
         FROM documents d LEFT JOIN sources s ON s.id = d.source_id WHERE d.uuid = ?`,
      )
      .get(target.uuid) as { uuid: string; kind: string; type: string; nameEn: string; level: number | null; rarity: string | null; category: string | null; img: string | null; remaster: number; translated: number; data: string; ru: string | null; source: string | null } | undefined;
    if (!row) return null;
    const dictionary = words();
    const localized = expandLocalize(applyPatch(JSON.parse(row.data) as Json, row.ru ? (JSON.parse(row.ru) as unknown) : null), dictionary) as Json;
    const heightened = row.kind === 'spell' && rank && rank > 0 ? spellHeightenMeta(localized, rank) : null;
    const card = buildCard({ ...row, remaster: Boolean(row.remaster), heightened }, localized, dictionary);
    return { card, links: localLinks(cardTexts(card)), page: null };
  } catch (error) {
    log.add('warn', `Карточка не собралась: ${(error as Error).message}`);
    return null;
  }
}

/** Поиск карточки состояния/эффекта в локальной базе по slug (когда нет itemId или offline). */
export function localCardBySlug(slug: string): PhoneCard | null {
  if (!slug) return null;
  try {
    const row = db()
      .prepare(
        `SELECT d.uuid FROM documents d WHERE d.slug = ? ORDER BY CASE WHEN d.kind = 'condition' THEN 0 ELSE 1 END, d.id LIMIT 1`,
      )
      .get(slug) as { uuid: string } | undefined;
    return row ? localCard(row.uuid) : null;
  } catch {
    return null;
  }
}

/** Карточка того, что лежит в листе своего персонажа: черта, заклинание, предмет. Запись уже переведена. */
export function localItemCard(
  doc: Json,
  uuid: string,
  heightened: { rank: number; baseRank: number; damage: { formula: string; type: string }[] } | null = null,
  formulaContext: FormulaContext | null = null,
  actionEffect: { itemId?: string | null; uuid?: string | null; name: string } | null = null,
): PhoneCard | null {
  try {
    if (isUnidentifiedDoc(doc)) {
      return { card: unidentifiedCard(doc, uuid), links: {}, page: null };
    }
    const type = String(doc['type'] ?? '');
    const physical = ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'kit', 'book'];
    const kind = physical.includes(type) ? 'equipment' : ['spell', 'feat', 'action', 'effect', 'condition', 'ancestry', 'heritage', 'background', 'class', 'deity'].includes(type) ? type : 'other';
    const system = (doc['system'] ?? {}) as Json;
    const level = (system['level'] as Json | undefined)?.['value'];
    const publication = (system['publication'] ?? {}) as Json;
    const dictionary = words();
    const card = buildCard(
      {
        uuid,
        kind,
        type,
        nameEn: String(doc['name'] ?? ''),
        level: typeof level === 'number' ? level : null,
        rarity: typeof (system['traits'] as Json | undefined)?.['rarity'] === 'string' ? ((system['traits'] as Json)['rarity'] as string) : null,
        img: typeof doc['img'] === 'string' ? doc['img'] : null,
        source: typeof publication['title'] === 'string' && publication['title'] ? (publication['title'] as string) : null,
        remaster: publication['remaster'] === true,
        translated: 2,
        heightened,
        formulaContext,
        actionEffect,
      },
      expandLocalize(doc, dictionary) as Json,
      dictionary,
    );
    return { card, links: localLinks(cardTexts(card)), page: null };
  } catch (error) {
    log.add('warn', `Карточка предмета не собралась: ${(error as Error).message}`);
    return null;
  }
}
