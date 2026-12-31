/**
 * Противодействие (Counteract) по правилам Pathfinder 2e (Блок 4.3).
 *
 * Таблица максимального ранга противодействия относительно ранга эффекта/заклинания (counteractRank):
 *  - Критический успех: не выше (counteractRank + 3)
 *  - Успех:             не выше (counteractRank + 1)
 *  - Провал:            строго ниже counteractRank (не выше counteractRank - 1)
 *  - Критический провал: не удалось (null)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readAfflictions } from './afflictions.ts';
import type { CheckOutcome } from './action-effects.ts';
import type { ItemCastContext } from './item-spells.ts';

type Any = any;

export interface CounteractResult {
  counteractRank: number;
  maxRank: number | null;
  succeeded: boolean | null;
  summary: string;
}

export interface CounteractTargetEntry {
  kind: 'effect' | 'affliction';
  id: string;
  actorId: string;
  actorName: string;
  name: string;
  dc: number | null;
  rank: number;
  revealed: boolean;
}

export interface PhoneCounteractTarget {
  kind: 'effect' | 'affliction';
  id: string;
  actorId: string;
  actorName: string;
  name: string;
}

export interface CounteractRequest {
  title: string;
  spellId?: string | null;
  entryId?: string | null;
  slot?: number | null;
  spendSlot?: boolean;
  rank?: number | null;
  statistic?: string | null;
  fixedMod?: number | null;
  rankSpec?: string | null;
  targetActorId?: string | null;
  targetEffect?: { kind: 'effect' | 'affliction'; id: string } | null;
  manualDc?: number | null;
  itemCast?: ItemCastContext | null;
}

const STANDARD_LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

function levelDc(level: number): number {
  const idx = Math.max(0, Math.min(STANDARD_LEVEL_DC.length - 1, Math.trunc(level)));
  return STANDARD_LEVEL_DC[idx]!;
}

/** Максимальный ранг эффекта, который удаётся рассеять при данной степени успеха. */
export function counteractMaxRank(counteractRank: number, outcome: CheckOutcome): number | null {
  const r = Math.max(1, Math.trunc(counteractRank) || 1);
  switch (outcome) {
    case 'criticalSuccess':
      return r + 3;
    case 'success':
      return r + 1;
    case 'failure':
      return r > 1 ? r - 1 : null;
    case 'criticalFailure':
      return null;
  }
}

/** Считает итог противодействия и понятное русское резюме. */
export function evaluateCounteract(
  counteractRank: number,
  outcome: CheckOutcome,
  targetRank?: number | null,
): CounteractResult {
  const r = Math.max(1, Math.trunc(counteractRank) || 1);
  const maxRank = counteractMaxRank(r, outcome);
  const hasTarget = typeof targetRank === 'number' && Number.isFinite(targetRank) && targetRank > 0;
  const succeeded = hasTarget ? maxRank !== null && targetRank <= maxRank : null;
  if (maxRank === null) {
    return {
      counteractRank: r,
      maxRank: null,
      succeeded: hasTarget ? false : null,
      summary: outcome === 'criticalFailure'
        ? `Противодействие (ранг ${r}): крит. провал — рассеивание не удалось`
        : `Противодействие (ранг ${r}): провал — эффект не рассеян (нужен ранг ниже ${r})`,
    };
  }
  if (hasTarget) {
    return {
      counteractRank: r,
      maxRank,
      succeeded,
      summary: succeeded
        ? `Противодействие (ранг ${r}): успех — макс. ранг ${maxRank} ≥ ранга цели ${targetRank} (эффект снят)`
        : `Противодействие (ранг ${r}): недостаточно — макс. ранг ${maxRank} < ранга цели ${targetRank}`,
    };
  }
  return {
    counteractRank: r,
    maxRank,
    succeeded: null,
    summary: `Противодействие (ранг ${r}): рассеивает эффекты вплоть до ${maxRank}-го ранга включительно`,
  };
}

// Подавление эффекта по рангу, ответная проверка самого противника и автоматическое
// аннулирование не требуют броска противодействия от заклинателя.
const NO_COUNTERACT_ROLL = new Set(["light","darkness","restoration","counter-performance","vital-beacon","lament","overflowing-sorrow","unending-tears","mantle-of-the-melting-heart","chromatic-wall","nullify"]);

const KNOWN_COUNTERACT_SLUGS = new Set([
  'dispel-magic',
  'cleanse-affliction',
  'clear-mind',
  'sound-body',
  'sure-footing',
  'bless',
  'bane',
  'benediction',
  'malediction',
  'quench',
  'neutralize-poison',
  'remove-curse',
  'remove-disease',
  'break-with-fate',
  'disrupting-weapons',
  // Выверено сплошным аудитом v0.5.4: активные проверки Противодействия
  'chilling-darkness',
  'holy-light',
  'eclipse-burst',
  'moonburst',
  'moonlight-ray',
  'sunburst',
  'extract-poison',
  'purging-toxins',
  'putrefy-food-and-drink',
  'enhance-victuals',
  'soothing-ballad',
  'symphony-of-the-unfettered-heart',
  'silvers-refrain',
  'spell-turning',
  'planar-tether',
  'planar-seal',
  'diadem-of-divine-radiance',
  'unblinking-flame-revelation',
  'swallow-light',
  'return-to-essence',
  'dispelling-globe',
  'spell-immunity',
  'truesight',
  'glimpse-the-truth',
]);

/** Определяет, совершает ли заклинание активную проверку Противодействия (а не просто пассивно упоминает, что ему можно противодействовать). */
export function detectSpellCounteract(spell: Any): boolean {
  if (!spell) return false;
  const slug = String(spell.slug ?? spell.system?.slug ?? '').toLowerCase();
  if (NO_COUNTERACT_ROLL.has(slug)) return false;
  if (KNOWN_COUNTERACT_SLUGS.has(slug)) return true;
  const html = String(spell.system?.description?.value ?? spell._source?.system?.description?.value ?? '');
  if (!html) return false;
  if (/@Counteract\[/i.test(html)) return true;
  if (html.includes('E4Q7EiSG18sIvFwg')) {
    const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (/(?:нельзя|не\s+может|impossible\s+to|cannot\s+be)\s+противодейств/i.test(plain)) return false;
    return true;
  }
  const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return /(?:попытайтесь|совершите\s+попытку|может|можете)\s+противодейств|attempts?\s+(?:to|a)\s+counteract|\bcan\s+counteract\b/i.test(plain);
}

/** Собирает активные эффекты и недуги цели, которым можно противодействовать. */
export function counteractTargetsOf(actor: Any, allActors: Any[]): CounteractTargetEntry[] {
  if (!actor) return [];
  const out: CounteractTargetEntry[] = [];
  const actorMap = new Map<string, Any>(allActors.map((a) => [String(a.id), a]));
  const uuidMap = new Map<string, Any>(allActors.filter((a) => a.uuid).map((a) => [String(a.uuid), a]));

  for (const effect of actor.itemTypes?.effect ?? []) {
    if (effect.isExpired) continue;
    if (effect.flags?.lodge?.internalAfflictionSpeed) continue;
    const rawLevel = Number(effect.level ?? effect.system?.level?.value ?? 1) || 1;
    const rank = Math.max(1, Math.min(10, rawLevel));
    let dc: number | null = null;
    const originUuid = String(effect.system?.context?.origin?.actor ?? '');
    const originActor = originUuid ? (uuidMap.get(originUuid) ?? actorMap.get(originUuid.split('.').pop() ?? '')) : null;
    if (originActor) {
      const spellDc = originActor.spellcasting?.contents
        ?.map((e: Any) => Number(e.statistic?.dc?.value ?? 0))
        .find((v: number) => v > 0);
      const classDc = Number(originActor.classDC?.dc?.value ?? 0) || null;
      dc = spellDc || classDc || null;
    }
    if (dc === null) {
      dc = levelDc(Math.max(1, rank * 2 - 1));
    }
    out.push({
      kind: 'effect',
      id: String(effect.id),
      actorId: String(actor.id),
      actorName: String(actor.name ?? ''),
      name: String(effect.name ?? 'Эффект'),
      dc,
      rank,
      revealed: true,
    });
  }

  for (const aff of readAfflictions(actor)) {
    // Ранг недуга — половина его уровня (минимум 1); если уровень не задан, оцениваем по КС.
    const approxLevel = Math.max(1, Math.min(20, Math.round((aff.dc - 14) / 1.35)));
    const rank = Math.max(1, Math.ceil(approxLevel / 2));
    out.push({
      kind: 'affliction',
      id: aff.id,
      actorId: String(actor.id),
      actorName: String(actor.name ?? ''),
      name: `${aff.name} (стадия ${aff.stage})`,
      dc: aff.dc,
      rank,
      revealed: aff.revealed === true,
    });
  }

  return out;
}

/** Версия списка целей противодействия для телефона игрока — строго без КС и ранга; нераскрытые недуги видны как «Неизвестный недуг». */
export function toPhoneCounteractTargets(list: CounteractTargetEntry[]): PhoneCounteractTarget[] {
  return list.map(({ kind, id, actorId, actorName, name, revealed }) => ({
    kind,
    id,
    actorId,
    actorName,
    name: kind === 'affliction' && !revealed ? 'Неизвестный недуг' : name,
  }));
}
