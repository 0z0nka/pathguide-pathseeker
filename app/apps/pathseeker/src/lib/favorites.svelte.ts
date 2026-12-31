/**
 * Избранное для заклинаний, чар и снаряжения на устройстве (общий список для всех героев телефона).
 */
const FAVORITES_KEY = 'pathseeker.favorites';

function readFavorites(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? new Set(parsed.filter((item): item is string => typeof item === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export class Favorites {
  private set = $state<Set<string>>(readFavorites());

  get items(): ReadonlySet<string> {
    return this.set;
  }

  has(uuid: string): boolean {
    return this.set.has(uuid);
  }

  toggle(uuid: string): void {
    const next = new Set(this.set);
    if (next.has(uuid)) next.delete(uuid);
    else next.add(uuid);
    this.set = next;
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify([...next]));
    } catch {
      // не сохранилось — до перезапуска всё равно действует
    }
  }
}

export const favorites = new Favorites();
