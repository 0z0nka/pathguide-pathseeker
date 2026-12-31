/**
 * Определение предметов-носителей заклинаний (свитки, волшебные палочки, колоды чар).
 * Используется каталогом конструктора, навигатором библиотеки и окном выбора предмета при добавлении.
 */

export interface SpellContainerSpec {
  /** Максимальный ранг заклинания (0 для колоды чар, 1–10 для свитков и палочек). */
  maxRank: number;
  /** true — можно выбрать только чары (cantrip); false — обычные заклинания до maxRank включительно. */
  cantripOnly: boolean;
}

const EXCLUDED_SLUGS = new Set([
  'scroll-robes',
  'scroll-belt',
  'summoning-handscroll',
  'pistol-wand',
  'scrollstaff',
  'wand-cane',
  'wand-implement',
  'wandering-pipe',
  'wanderers-staff',
  'wanderers-staff-greater',
]);

/**
 * Определяет, нужно ли при добавлении/покупке предмета открыть окно выбора заклинания.
 * Если предмет уже несёт встроенное заклинание (hasSpell === true) или не является свитком/палочкой/колодой чар — null.
 */
export function detectSpellContainer(info: {
  slug?: string | null;
  type?: string | null;
  subtype?: string | null;
  level?: number | null;
  hasSpell?: boolean;
}): SpellContainerSpec | null {
  if (info.hasSpell) return null;
  const slug = (info.slug ?? '').trim().toLowerCase();
  if (slug && (EXCLUDED_SLUGS.has(slug) || slug.includes('-scroll-case-'))) return null;

  if (slug === 'cantrip-deck-5-pack' || slug === 'cantrip-deck-full-pack') {
    return { maxRank: 0, cantripOnly: true };
  }

  const subtype = (info.subtype ?? '').trim().toLowerCase();
  const scrollMatch = /^scroll-of-(\d+)(?:st|nd|rd|th)-rank-spell$/.exec(slug);
  if (subtype === 'scroll' || scrollMatch) {
    const rawRank = scrollMatch ? Number(scrollMatch[1]) : Math.floor(((info.level ?? 1) + 1) / 2);
    const maxRank = Math.max(1, Math.min(10, rawRank || 1));
    return { maxRank, cantripOnly: false };
  }

  const wandSlugMatch = /^(?:magic-wand|cyrusian-wand|wand-of-[a-z-]+)-(\d+)(?:st|nd|rd|th)-rank(?:-spell)?$/.exec(slug);
  if ((subtype === 'wand' && /^magic-wand/.test(slug)) || wandSlugMatch) {
    const rawRank = wandSlugMatch ? Number(wandSlugMatch[1]) : Math.floor(((info.level ?? 3) - 1) / 2);
    const maxRank = Math.max(1, Math.min(9, rawRank || 1));
    return { maxRank, cantripOnly: false };
  }

  return null;
}
