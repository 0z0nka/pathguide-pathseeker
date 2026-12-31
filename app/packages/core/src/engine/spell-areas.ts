/**
 * Ауры и эманации заклинаний по правилам PF2e.
 *
 * Тип определяется по данным, а не по названию заклинания:
 *  - «own-aura» — у эффекта своё правило Aura («Благословение», «Сфера защитника»): эффект вешается на заклинателя,
 *    дальше система сама раздаёт его тем, кто в зоне, и снимает с вышедших;
 *  - «aura» — у заклинания признак «аура», а у эффекта своей ауры нет («Порча», «Злословие»): на заклинателя кладётся
 *    носитель ауры с тем же правилом системы — вышел из зоны, эффект снят, вошёл — получил;
 *  - «once» — эманация без признака «аура» («Гимн отваги»): эффект получают те, кто был в зоне при сотворении,
 *    отойдя, его не теряют.
 * Кому: союзникам (и самому заклинателю), врагам или всем в зоне — по правилу ауры, иначе по тексту заклинания.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Any = any;

export type AreaKind = 'own-aura' | 'aura' | 'once';
/** self — только сам заклинатель (бонус себе), allies — он и союзники, enemies — враги, all — все в области. */
export type AreaSide = 'self' | 'allies' | 'enemies' | 'all';

export interface SpellAreaKind {
  kind: AreaKind;
  side: AreaSide;
  /** Почему так: для отчёта и подсказки на карте. */
  reason: string;
}

const systemOf = (item: Any): Any => item?.system ?? item?._source?.system ?? {};

/** Тип ауры или эманации заклинания и кому его эффект. effect — готовый эффект заклинания (может не быть). */
export function spellAreaKind(spell: Any, effect: Any): SpellAreaKind {
  const system = systemOf(spell);
  const rules: Any[] = systemOf(effect).rules ?? [];
  const aura = rules.find((rule) => rule?.key === 'Aura');
  if (aura) {
    const affects = new Set(((aura.effects ?? []) as Any[]).map((item) => String(item?.affects ?? 'all')));
    const side: AreaSide = affects.size === 1 && affects.has('allies') ? 'allies' : affects.size === 1 && affects.has('enemies') ? 'enemies' : (aura.effects ?? []).length ? 'all' : sideFromText(system);
    return { kind: 'own-aura', side, reason: 'у эффекта своя аура' };
  }
  const traits: string[] = system.traits?.value ?? [];
  const side = sideFromText(system);
  if (traits.includes('aura')) return { kind: 'aura', side, reason: 'признак «аура»' };
  return { kind: 'once', side, reason: system.area?.type === 'emanation' ? 'эманация без признака «аура»' : 'область' };
}

/**
 * Кому эффект — по тексту: цели («вы и союзники в области», «враги в области») и первому абзацу описания.
 * Движок видит записи с переводом, скрипт проверки — по-английски: понимаются оба языка.
 */
export function sideFromText(system: Any): AreaSide {
  const target = String(system.target?.value ?? '').toLowerCase();
  const description = String(system.description?.value ?? '')
    .split(/<hr\s*\/?>/i)[0]!
    .replace(/<[^>]+>/g, ' ')
    .toLowerCase();
  const alliesIn = (text: string): boolean => /\b(?:all(?:y|ies|ied)|companions|you and)\b|союзн|компаньон|спутник|вы и /.test(text);
  // Бонус самому заклинателю («Рёв дракона», «Погребальная маска», «Барьер несокрушимой волны»): эффект — только ему,
  // даже если враги в области что-то бросают.
  if (/\b(?:grants? you|granting you|you gain|you become|your body)\b|(?:да[её]т|дающ\S*|давая) вам|вы получаете|вы становитесь|ваше тело/.test(description) && !alliesIn(description) && !alliesIn(target)) return 'self';
  const pick = (text: string): AreaSide | null => {
    const allies = alliesIn(text);
    const enemies = /\benem(?:y|ies)\b|\bfoes?\b|враг/.test(text);
    if (enemies && !allies) return 'enemies';
    if (allies && !enemies) return 'allies';
    if (allies && enemies) return null;
    if (/\b(?:all creatures|each creature|creatures in the|all living|everyone)\b|(?:все|каждое|каждый|любое) (?:живые )?существ|существа в области/.test(text)) return 'all';
    return null;
  };
  return pick(target) ?? pick(description) ?? 'allies';
}

export interface ExpandingAuraSpec {
  mode: 'mandatory' | 'optional';
  initialFeet: number;
  stepFeet: number;
  maxFeet: number | null;
  triggerSave?: boolean;
  effectUuids?: string[];
}

const KNOWN_EXPANDING_AURAS: Record<string, ExpandingAuraSpec> = {
  bless: {
    mode: 'optional',
    initialFeet: 15,
    stepFeet: 10,
    maxFeet: 105,
    effectUuids: ['Compendium.pf2e.spell-effects.Item.Gqy7K6FnbLtwGpud'],
  },
  benediction: {
    mode: 'optional',
    initialFeet: 15,
    stepFeet: 10,
    maxFeet: 105,
    effectUuids: ['Compendium.pf2e.spell-effects.Item.GogALNdgQ7Fn5oMG'],
  },
  bane: {
    mode: 'optional',
    initialFeet: 10,
    stepFeet: 10,
    maxFeet: 100,
    triggerSave: true,
    effectUuids: ['Compendium.pf2e.spell-effects.Item.UTLp7omqsiC36bso'],
  },
  malediction: {
    mode: 'optional',
    initialFeet: 10,
    stepFeet: 10,
    maxFeet: 100,
    triggerSave: true,
    effectUuids: ['Compendium.pf2e.spell-effects.Item.1jX8W0eyMPJ0MFKY'],
  },
  'protective-wards': {
    mode: 'mandatory',
    initialFeet: 5,
    stepFeet: 5,
    maxFeet: 30,
    effectUuids: ['Compendium.pf2e.spell-effects.Item.5p3bKvWsJgo83FS1'],
  },
  'divine-aura': {
    mode: 'mandatory',
    initialFeet: 10,
    stepFeet: 10,
    maxFeet: 100,
  },
  'consuming-darkness': {
    mode: 'mandatory',
    initialFeet: 10,
    stepFeet: 5,
    maxFeet: 60,
  },
  'morass-of-ages': {
    mode: 'mandatory',
    initialFeet: 5,
    stepFeet: 5,
    maxFeet: 60,
  },
  'poltergeists-fury': {
    mode: 'mandatory',
    initialFeet: 20,
    stepFeet: 10,
    maxFeet: 100,
  },
  'reapers-lantern': {
    mode: 'optional',
    initialFeet: 5,
    stepFeet: 5,
    maxFeet: 55,
    triggerSave: true,
  },
  'awaken-entropy': {
    mode: 'mandatory',
    initialFeet: 10,
    stepFeet: 10,
    maxFeet: 40,
  },
  'hungry-depths': {
    mode: 'mandatory',
    initialFeet: 5,
    stepFeet: 5,
    maxFeet: 15,
  },
  'conjured-clockwork': {
    mode: 'mandatory',
    initialFeet: 10,
    stepFeet: 5,
    maxFeet: null,
  },
  'roses-thorns': {
    mode: 'mandatory',
    initialFeet: 20,
    stepFeet: 5,
    maxFeet: null,
  },
  wildfire: {
    mode: 'mandatory',
    initialFeet: 10,
    stepFeet: 5,
    maxFeet: null,
  },
  'pied-piping': {
    mode: 'optional',
    initialFeet: 15,
    stepFeet: 5,
    maxFeet: null,
  },
};

/** Распознаёт заклинания, область/ауру которых можно расширять при Поддержании. */
export function detectExpandingAuraSpell(spell: Any): ExpandingAuraSpec | null {
  if (!spell) return null;
  const sys = systemOf(spell);
  const slug = String(spell.slug ?? sys.slug ?? '').toLowerCase();
  if (slug && KNOWN_EXPANDING_AURAS[slug]) {
    return { ...KNOWN_EXPANDING_AURAS[slug]! };
  }
  const desc = String(sys.description?.value ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (!/(?:поддерж|sustain)/i.test(desc)) return null;
  const m =
    /(?:увеличи(?:ть|вается)\s+(?:радиус|эманацию|область)[^.]{0,40}?\sна\s+|expand\s+the\s+radius[^.]{0,30}?\sby\s+|increase\s+the\s+(?:emanation's\s+|burst's\s+|aura's\s+)?radius\s+by\s+)(\d+)\s*(?:фут|фт|feet|foot)/i.exec(
      desc,
    );
  if (!m) return null;
  const stepFeet = Number(m[1]) || 5;
  const initialFeet = Number(sys.area?.value) || stepFeet;
  const mMax = /(?:максимум\s+до|до\s+максимума\s+в|to\s+a\s+maximum\s+of)\s+(\d+)\s*(?:фут|фт|feet|foot)/i.exec(desc);
  const maxFeet = mMax ? Number(mMax[1]) || null : null;
  const mandatory = Boolean(sys.duration?.sustained);
  return {
    mode: mandatory ? 'mandatory' : 'optional',
    initialFeet,
    stepFeet,
    maxFeet,
  };
}
