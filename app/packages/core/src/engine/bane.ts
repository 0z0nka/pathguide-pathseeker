/** Вид задаётся для конкретной вещи. Рецепты боеприпасов охватывают меньше видов, чем руна. */
const formulas = [
  { id: 'aberration', label: 'Аберрации' },
  { id: 'animal', label: 'Животные' },
  { id: 'beast', label: 'Чудовища' },
  { id: 'dragon', label: 'Драконы' },
  { id: 'fey', label: 'Феи' },
  { id: 'giant', label: 'Гиганты' },
  { id: 'ooze', label: 'Слизи' },
  { id: 'fungus-plant', label: 'Грибковые и растения' },
];
const runeKinds = [
  ...formulas,
  { id: 'celestial', label: 'Небожители' },
  { id: 'construct', label: 'Конструкции' },
  { id: 'elemental', label: 'Элементали' },
  { id: 'fiend', label: 'Бесы' },
  { id: 'monitor', label: 'Наблюдатели' },
];

export function baneChoices(item: any) {
  if (item.type === 'ammo' && item.slug?.startsWith('bane-ammunition-')) return formulas;
  if (item.slug === 'bane-oil') return runeKinds;
  if (item.type === 'weapon' && item.system.runes?.property?.includes('bane')) return runeKinds;
  return [];
}

export function baneChoice(item: any) {
  return baneChoices(item).find(c => c.id === item.flags?.lodge?.bane);
}

export function banePredicate(id: string) {
  return id === 'fungus-plant' ? [{ or: ['target:trait:fungus', 'target:trait:plant'] }] : ['target:trait:' + id];
}
