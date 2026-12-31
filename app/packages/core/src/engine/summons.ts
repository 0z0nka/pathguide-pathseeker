/**
 * Призыв существ по заклинаниям :
 *  - Таблица заклинаний призыва PF2e Remaster и максимального уровня существа по рангу;
 *  - Признаки допустимых существ для выбора из бестиария;
 *  - Вспомогательные определения призванных актёров (`companionKind: 'summon'`).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { companionLinkOf } from './companions.ts';

type Any = any;

export interface SummonSpellSpec {
  slug: string;
  traits: string[];
  maxRankCap?: number;
  creatureUuid?: string;
  fixedLevel?: number;
}

export const SUMMON_SPELLS: Record<string, SummonSpellSpec> = {
  'summon-animal': { slug: 'summon-animal', traits: ['animal'] },
  'summon-fey': { slug: 'summon-fey', traits: ['fey'] },
  'summon-undead': { slug: 'summon-undead', traits: ['undead'] },
  'summon-construct': { slug: 'summon-construct', traits: ['construct'] },
  'summon-plant-or-fungus': { slug: 'summon-plant-or-fungus', traits: ['plant', 'fungus'] },
  'summon-elemental': { slug: 'summon-elemental', traits: ['elemental'] },
  'summon-dragon': { slug: 'summon-dragon', traits: ['dragon'] },
  'summon-fiend': { slug: 'summon-fiend', traits: ['fiend'] },
  'summon-celestial': { slug: 'summon-celestial', traits: ['celestial'] },
  'summon-giant': { slug: 'summon-giant', traits: ['giant'] },
  'summon-monitor': { slug: 'summon-monitor', traits: ['monitor'] },
  'summon-entity': { slug: 'summon-entity', traits: ['aberration'] },
  'summon-anarch': { slug: 'summon-anarch', traits: ['celestial', 'monitor', 'fiend'] },
  'summon-axiom': { slug: 'summon-axiom', traits: ['celestial', 'monitor', 'fiend'] },
  'summon-lesser-servitor': { slug: 'summon-lesser-servitor', traits: ['celestial', 'fiend', 'monitor', 'animal'], maxRankCap: 4 },
  // Описание ссылается на конкретную карточку, уровень при усилении не меняется.
  'phantasmal-minion': { slug: 'phantasmal-minion', traits: ['force'], creatureUuid: 'Compendium.pf2e.pathfinder-bestiary.Actor.j7NNPfZwD19BwSEZ', fixedLevel: -1 },
  'gray-shadow': { slug: 'gray-shadow', traits: ['undead'], creatureUuid: 'Compendium.pf2e.pathfinder-monster-core.Actor.5meW7DytYnF7Iq2V', fixedLevel: 7 },
};

/** Таблица PF2e Remaster: ранг заклинания призыва (1..10) -> макс. уровень существа. */
const SUMMON_LEVEL_BY_RANK = [-1, -1, 1, 2, 3, 5, 7, 9, 11, 13, 15];

export function summonMaxLevel(spellSlug: string, castRank: number): number {
  const spec = SUMMON_SPELLS[spellSlug];
  const rawRank = Math.max(1, Math.min(10, Math.trunc(Number(castRank) || 1)));
  const effectiveRank = spec?.maxRankCap ? Math.min(spec.maxRankCap, rawRank) : rawRank;
  return spec?.fixedLevel ?? SUMMON_LEVEL_BY_RANK[effectiveRank] ?? -1;
}

export interface SpellSummonView {
  slug: string;
  traits: string[];
  maxLevel: number;
  creatureUuid?: string;
}

export function spellSummonInfo(spell: Any, castRank: number): SpellSummonView | null {
  const slug = String(spell?.slug ?? spell?.system?.slug ?? '').toLowerCase();
  const spec = SUMMON_SPELLS[slug];
  if (!spec) return null;
  return {
    slug,
    traits: [...spec.traits],
    ...(spec.creatureUuid ? { creatureUuid: spec.creatureUuid } : {}),
    maxLevel: summonMaxLevel(slug, castRank),
  };
}

export const summonSpellKey = (summonActorId: string): string => `summon:${summonActorId}`;

export function isSummonActor(actor: Any): boolean {
  const link = companionLinkOf(actor);
  return link?.kind === 'summon';
}
