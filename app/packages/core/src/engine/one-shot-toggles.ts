/**
 * Классификация одноразовых переключателей (боевых и магических) для автосброса после удара или заклинания (Блок 2.1).
 * Стойки, режимы оружия/хвата, условия окружения и длительные классовые состояния (Ярость, Перегрузка, Добыча и т. п.)
 * НИКОГДА не сбрасываются.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

export type OneShotToggleKind = 'strike' | 'spell';

type Any = any;

/** Точный список одноразовых магических опций (формовка заклинаний / усиления). */
const ONE_SHOT_SPELL_OPTIONS = new Set([
  'spellshape',
  'reach-spell',
  'widen-spell',
  'conceal-spell',
  'silent-spell',
  'quickened-casting',
  'overwhelming-energy',
  'split-slot',
  'steady-spellcasting',
  'amp',
  'psychic-amp',
  'nonlethal-spell',
  'merciful-spell',
  'energy-ablation',
  'melodious-spell',
  'fortifying-pebble',
  'shadow-spell',
  'careful-spell',
  'echoing-spell',
  'familiar-conduit',
  'spell-delivery',
]);

/** Точный список одноразовых боевых опций (приёмы/усиления ударов). */
const ONE_SHOT_STRIKE_OPTIONS = new Set([
  'finisher',
  'hunters-aim',
  'vicious-swing',
  'power-attack',
  'double-slice',
  'brutal-finish',
  'stunning-fist',
  'stunning-blows',
  'megaton-strike',
  'megaton',
  'sniping-duo',
  'sniper-aim',
  'vital-shot',
  'exacting-strike',
  'certain-strike',
  'knockdown',
  'slam-down',
  'crashing-slam',
  'improved-knockdown',
  'intimidating-strike',
  'shatter-defenses',
  'snagging-strike',
  'combat-grab',
  'dazing-blow',
  'flurry-of-blows',
  'ki-strike',
  'inner-upheaval',
  'twin-takedown',
  'hunted-shot',
  'sudden-charge',
  'swipe',
  'whirlwind-strike',
  'predators-pounce',
  'advantageous-assault',
  'felling-strike',
  'one-shot-one-kill',
  'siegebreaker-damage',
  'channel-smite',
  'spellstrike',
  'take-aim',
  'tumble-behind',
  'overwhelming-combination',
  'hellbreaker-strike',
  'flowing-spirit-strike',
  'fracture-mountains',
  'liars-hidden-blade',
  'furious-strike',
  'beasts-charge',
  'sickening-assault',
  'swarming-assault',
  'tendril-strike',
  'fiendish-lunge',
  'diving-skewer',
  'rolling-charge',
  'triangle-shot',
  'recharging-flurry',
  'trick-attack',
  'charged-shot',
  'called-shot',
  'penetrating-fire',
  'risky-reload',
  'deadly-aim',
  'impossible-volley',
]);

/** Подстроки опций, которые ВСЕГДА означают постоянный режим, стойку, ситуацию или ауру (не сбрасывать!). */
const NEVER_RESET_SUBSTRINGS = [
  'stance',
  'mode',
  'form',
  'grip',
  'two-handed',
  'versatile',
  'modular',
  'action-cost',
  'elemental-blast',
  'overdrive',
  'rage',
  'arcane-cascade',
  'panache',
  'hunt-prey',
  'hunted-prey',
  'pursue-a-lead',
  'sneak-attack',
  'flanked',
  'flanking',
  'cover',
  'concealed',
  'hidden',
  'light',
  'darkness',
  'water',
  'terrain',
  'mounted',
  'riding',
  'aura',
  'target:',
  'self:',
  'environment',
  'temperature',
  'in-water',
  'bright-light',
  'dim-light',
  'precision-hunters-edge',
  'exploit-vulnerability',
  'ward',
  'implement',
  'dangerous-sorcery',
];

const COMBAT_STRIKE_DOMAINS = new Set([
  'strike-attack-roll',
  'strike-damage',
  'melee-strike-damage',
  'ranged-strike-damage',
  'attack-roll',
  'damage',
]);

const NON_ONE_SHOT_TRAITS = new Set(['stance', 'aura', 'polymorph', 'exploration', 'downtime']);
const ONE_SHOT_STRIKE_TRAITS = new Set(['flourish', 'finisher', 'press', 'open']);

/**
 * Определяет, является ли переключатель одноразовым боевым ('strike'), одноразовым магическим ('spell')
 * или обычным постоянным переключателем (null).
 */
export function classifyOneShotToggle(
  actor: Any,
  toggle: { domain?: string | null; option?: string | null; itemId?: string | null },
): OneShotToggleKind | null {
  const option = String(toggle.option ?? '').trim().toLowerCase();
  const domain = String(toggle.domain ?? '').trim().toLowerCase();
  if (!option) return null;

  for (const part of NEVER_RESET_SUBSTRINGS) {
    if (option.includes(part)) return null;
  }

  const item = toggle.itemId ? (actor?.items?.get?.(toggle.itemId) ?? null) : null;
  const itemType = String(item?.type ?? '').toLowerCase();
  const itemTraits: string[] = Array.isArray(item?.system?.traits?.value)
    ? item.system.traits.value.map((t: Any) => String(t).toLowerCase())
    : [];

  if (itemTraits.some((t) => NON_ONE_SHOT_TRAITS.has(t))) return null;

  if (ONE_SHOT_SPELL_OPTIONS.has(option) || option.includes('spellshape')) {
    return 'spell';
  }
  if (itemTraits.includes('spellshape') || itemTraits.includes('metamagic')) {
    return 'spell';
  }
  if (domain.includes('spell') && option !== 'action-cost') {
    return 'spell';
  }

  if (ONE_SHOT_STRIKE_OPTIONS.has(option)) {
    return 'strike';
  }

  if (['equipment', 'weapon', 'armor', 'shield', 'consumable'].includes(itemType)) {
    return null;
  }

  if (item && (itemType === 'feat' || itemType === 'action')) {
    const actionType = String(item.system?.actionType?.value ?? item.actionCost?.type ?? '').toLowerCase();
    if (actionType === 'passive' || actionType === 'reaction') return null;
    if (actionType === 'action' || actionType === 'free') {
      if (itemTraits.some((t) => ONE_SHOT_STRIKE_TRAITS.has(t))) return 'strike';
      if (COMBAT_STRIKE_DOMAINS.has(domain)) return 'strike';
    }
  }

  return null;
}
