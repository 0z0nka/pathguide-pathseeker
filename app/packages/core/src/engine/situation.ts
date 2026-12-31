/**
 * Позиция на карте при броске : расстояние до цели, досягаемость, шаг дистанции, малое укрытие.
 *
 * Расстояние, досягаемость, шаг дистанции и фланкирование считает сама система PF2e по жетонам на карте:
 * штраф за шаг дистанции и «застигнут врасплох» от фланкирования приходят в бросок её правилами.
 * Своё здесь одно — малое укрытие от существ на пути : в системе его нет, это ручное правило Foundry.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { actorToken } from '../foundry/documents.ts';
import { coverBlockers, GRID, type Rect } from '../map/geometry.ts';
import { armorProperty } from './gear.ts';

type Any = any;
const G = globalThis as Any;

export interface RollSituation {
  /** Расстояние между местами атакующего и цели в футах; null — кого-то из них нет на карте. */
  distance: number | null;
  /** Досягаемость атаки ближнего боя в футах. */
  reach: number | null;
  /** Шаг дистанции и предельная дистанция дальней атаки, футы. */
  range: { increment: number | null; max: number | null } | null;
  /** Какой по счёту шаг дистанции (1 — без штрафа). */
  rangeIncrement: number | null;
  outOfReach: boolean;
  outOfRange: boolean;
  /** Малое укрытие: через кого прошла линия атаки. */
  cover: { blockers: string[] } | null;
  /** Атакующий фланкирует цель (по правилам системы). */
  flanking: boolean;
  /** Цель от этого застигнута врасплох. */
  offGuard: boolean;
  /** Готовые строки для окна броска и журнала. */
  lines: string[];
}

function rectOf(token: Any): Rect {
  const width = (Number(token.width) || 1) * GRID;
  const height = (Number(token.height) || 1) * GRID;
  return { x: Number(token._source?.x ?? token.x) || 0, y: Number(token._source?.y ?? token.y) || 0, width: Math.max(width, GRID), height: Math.max(height, GRID) };
}

/** Жетоны актёра и цели на открытой карте; null — карты нет или кого-то на ней нет. */
function tokensOnMap(actor: Any, target: Any): { scene: Any; self: Any; other: Any } | null {
  const scene = G.canvas?.scene;
  if (!scene || !actor || !target || actor.id === target.id) return null;
  const self = actorToken(actor);
  const other = actorToken(target);
  if (self?.parent !== scene || other?.parent !== scene) return null;
  return { scene, self, other };
}

/** Соседи цели в пределах 5 футов, с учётом размера жетонов. Без карты расстояние неизвестно. */
export function adjacentCreatures(target: Any, exceptId: string): Any[] | null {
  const scene = G.canvas?.scene;
  const center = scene && actorToken(target);
  if (!center?.object || center.parent !== scene || center.flags?.lodge?.parked) return null;
  const neighbors = new Map<string, Any>();
  for (const token of scene.tokens.contents) {
    const actor = token.actor;
    if (!token.object || token.hidden || token.flags?.lodge?.parked || !actor?.isOfType?.('creature') || actor.isDead || actor.id === target.id || actor.id === exceptId) continue;
    if (center.object.distanceTo(token.object) <= 5) neighbors.set(actor.id, actor);
  }
  return [...neighbors.values()];
}

/** Через кого проходит линия от атакующего к цели: живые существа на карте, кроме самих атакующего и цели. */
export function lesserCover(actor: Any, target: Any, ranged = false): { blockers: string[] } | null {
  const found = tokensOnMap(actor, target);
  if (!found) return null;
  const others: { id: string; name: string; rect: Rect }[] = found.scene.tokens.contents
    .filter((token: Any) => token !== found.self && token !== found.other && !token.hidden && !token.flags?.lodge?.parked && token.actor && !token.actor.isDead && token.actor.isOfType?.('creature'))
    // Руна снимает только укрытие от своего владельца при дальней атаке союзника по врагу.
    .filter(({ actor: wearer }: Any) => !(ranged && wearer.isAllyOf(actor) && wearer.isEnemyOf(target) && armorProperty(wearer, 'aimAiding')))
    .map((token: Any) => ({ id: String(token.id), name: String(token.actor.name), rect: rectOf(token) }));
  const blockers = coverBlockers(rectOf(found.self), rectOf(found.other), others);
  return blockers.length ? { blockers: blockers.map((entry) => entry.name) } : null;
}

/** Эффект «Малое укрытие» для копии цели на время броска: +1 обстоятельства к КБ (как «Effect: Cover» системы). */
export function lesserCoverEffect(blockers: string[]): Any {
  return {
    _id: G.foundry.utils.randomID(16),
    type: 'effect',
    name: 'Малое укрытие',
    img: 'systems/pf2e/icons/conditions-2/status_acup.webp',
    system: {
      slug: 'lodge-lesser-cover',
      description: { value: `<p>Линия атаки проходит через: ${blockers.join(', ')}.</p>` },
      rules: [
        { key: 'RollOption', option: 'self:cover-level:lesser' },
        { key: 'RollOption', option: 'self:cover-bonus:1' },
        { key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 1, label: 'Малое укрытие' },
      ],
      duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
      start: { value: 0, initiative: null },
      tokenIcon: { show: false },
      traits: { value: [], rarity: 'common' },
      level: { value: 1 },
    },
  };
}

/**
 * На время броска копия цели «в обстоятельствах удара» получает малое укрытие. Копию строит система
 * (getContextualClone) — подмешиваем к ней эффект, саму цель не трогаем.
 */
export async function withCover<T>(target: Any, cover: { blockers: string[] } | null, action: () => Promise<T>): Promise<T> {
  if (!target || !cover) return action();
  const original = target.getContextualClone;
  if (typeof original !== 'function') return action();
  const effect = lesserCoverEffect(cover.blockers);
  Object.defineProperty(target, 'getContextualClone', {
    value(this: Any, options: string[] = [], ephemeral: Any[] = [], ...rest: Any[]) {
      return original.call(this, options, [...(ephemeral ?? []), effect], ...rest);
    },
    configurable: true,
    writable: true,
  });
  try {
    return await action();
  } finally {
    delete target.getContextualClone;
  }
}

const describeFeet = (feet: number): string => `${feet} фт`;

/** Чем бьют: удар (оружие или атака существа) или заклинание — для досягаемости и дистанции. */
export function rollSituation(actor: Any, target: Any, item: Any, options: { attack: boolean }): RollSituation | null {
  const found = tokensOnMap(actor, target);
  if (!found) return null;
  const selfObject = found.self.object;
  const otherObject = found.other.object;
  if (!selfObject || !otherObject) return null;
  const distance = Number(selfObject.distanceTo(otherObject));
  const situation: RollSituation = { distance: Number.isFinite(distance) ? distance : null, reach: null, range: null, rangeIncrement: null, outOfReach: false, outOfRange: false, cover: null, flanking: false, offGuard: false, lines: [] };
  if (situation.distance !== null) situation.lines.push(`Расстояние до цели: ${describeFeet(situation.distance)}`);
  const isWeapon = item?.isOfType?.('weapon', 'melee');
  const isSpell = item?.isOfType?.('spell');
  if (isWeapon && item.isMelee) {
    const reach = Number(actor.getReach?.({ action: 'attack', weapon: item }));
    if (Number.isFinite(reach)) {
      situation.reach = reach;
      const measured = Number(selfObject.distanceTo(otherObject, { reach }));
      situation.outOfReach = Number.isFinite(measured) && measured > reach;
      if (situation.outOfReach) situation.lines.push(`Цель дальше досягаемости (${describeFeet(reach)})`);
    }
  } else if (isWeapon || isSpell) {
    const range = item.range ?? null;
    if (range && (range.increment || range.max)) {
      situation.range = { increment: range.increment ?? null, max: range.max ?? null };
      if (range.increment && situation.distance !== null) {
        situation.rangeIncrement = Math.max(1, Math.ceil(situation.distance / range.increment));
        if (situation.rangeIncrement > 1) situation.lines.push(`Шаг дистанции ${situation.rangeIncrement} (по ${describeFeet(range.increment)})`);
      }
      if (range.max && situation.distance !== null && situation.distance > range.max) {
        situation.outOfRange = true;
        situation.lines.push(`Цель дальше предельной дистанции (${describeFeet(range.max)})`);
      }
    }
  }
  if (options.attack) {
    situation.cover = lesserCover(actor, target, item?.isRanged === true);
    if (situation.cover) situation.lines.push(`Малое укрытие у цели: +1 к КБ (на пути: ${situation.cover.blockers.join(', ')})`);
  }
  return situation;
}

/** Фланкирование по готовым признакам броска системы: «self:flanking» и «застигнут врасплох» у цели. */
export function addFlanking(situation: RollSituation | null, options: Iterable<string> | null | undefined): void {
  if (!situation || !options) return;
  const set = new Set(options);
  situation.flanking = set.has('self:flanking') || set.has('origin:flanking');
  situation.offGuard = set.has('target:condition:off-guard');
  if (situation.flanking && !situation.lines.some((line) => line.startsWith('Фланкирование'))) {
    situation.lines.push(situation.offGuard ? 'Фланкирование: цель застигнута врасплох (−2 к КБ)' : 'Фланкирование: на цель не действует');
  }
}
