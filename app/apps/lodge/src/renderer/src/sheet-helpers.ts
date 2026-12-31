import type { AfflictionInput, SpellView } from '@lodge/core';
import type { ParsedAffliction } from '@lodge/data';
import type { PendingTemplate, SaveRequest } from '../../shared/types';

export function labelValue(name: string): number | null {
  const match = /\s(\d+)\s*$/.exec(name.trim());
  return match ? Number(match[1]) : null;
}

export function blankAffliction(): ParsedAffliction {
  return {
    name: 'Новый недуг',
    kind: 'disease',
    save: 'fortitude',
    dc: 15,
    onsetSeconds: 0,
    onsetText: '',
    maxDurationSeconds: 0,
    maxDurationText: '',
    virulent: false,
    stages: [{ stage: 1, durationSeconds: 86400, durationText: '1 дн.', conditions: [], damage: null, text: '' }],
    sourceUuid: null,
  };
}

export function buildSpellTemplate(actorId: string, spell: SpellView): PendingTemplate | null {
  if (!spell.areaShape) return null;
  const hasSave = Boolean(spell.save);
  // Спасброска нет, а готовый эффект есть («Гимн отваги») — после установки он сам ложится на союзников.
  const hasEffect = !hasSave && spell.effect;
  return {
    type: spell.areaShape.type,
    size: spell.areaShape.size,
    label: spell.name,
    origin: {
      actorId,
      spellId: spell.id,
      rank: spell.rank,
      save: hasSave,
      effect: hasEffect,
      area: spell.areaEffect ?? null,
    },
    save: hasSave,
    effect: hasEffect,
    range: spell.range ?? null,
  };
}

export function buildSpellSaveAsk(
  actorId: string,
  spell: SpellView,
  book?: { entryId: string; slot: number | null },
): (Pick<SaveRequest, 'statistic' | 'basic' | 'title'> & {
  dc: number | null;
  originId: string | null;
  spell?: SaveRequest['spell'];
  variants?: SpellView['variants'];
  maxTargets?: number | null;
}) | null {
  if (!spell.save) return null;
  const statistic = (['fortitude', 'reflex', 'will'].includes(spell.save.statistic) ? spell.save.statistic : 'reflex') as SaveRequest['statistic'];
  return {
    title: spell.name,
    statistic,
    dc: spell.save.dc,
    basic: spell.save.basic,
    originId: actorId,
    // Всегда передаём spell (даже без урона), чтобы честно работали Недееспособность, 4 степени успеха, недуги, эффекты и списание ячейки (v0.5.4).
    spell: { actorId, spellId: spell.id, rank: spell.rank, hasDamage: Boolean(spell.damage), ...(book ? { ...book, spendSlot: !spell.cantrip } : {}) },
    ...(spell.variants?.length ? { variants: spell.variants } : {}),
    ...(spell.maxTargets ? { maxTargets: spell.maxTargets } : {}),
  };
}

export type { AfflictionInput };

export type SaveChoice = Pick<SaveRequest, 'targets' | 'statistic' | 'dc' | 'basic' | 'noSave' | 'degreeShift' | 'flatChecks'> & {
  overlayId?: string | null; actions?: 1 | 2 | 3 | null; variantId?: string | null;
};

export function selectedSave(spell: SaveRequest['spell'], choice: SaveChoice, variants?: SpellView['variants']) {
  const { overlayId, actions, variantId, ...rest } = choice;
  const variant = variants?.find((v) => v.id === variantId);
  return { ...rest, spell: spell ? { ...spell, ...(variant ? { overlayId, actions, variantId, hasDamage: variant.hasDamage } : {}) } : null };
}
