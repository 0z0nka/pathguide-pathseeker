import type { PhoneSubsystem } from '@lodge/sync';
import { buzz } from './device';
import { connection } from './connection.svelte';
import { background } from './native';

/**
 * Показанные Ведущим сцены подсистем PF2e (часть 10.6): строго безспойлерный вид
 * (без КС, скрытых препятствий, скрытых собеседников и заметок Ведущего).
 */
class SubsystemsStore {
  list = $state<PhoneSubsystem[]>([]);
  fresh = $state(false);

  constructor() {
    connection.onSubsystems = (items) => this.handle(items);
  }

  private handle(items: PhoneSubsystem[]): void {
    const known = new Set(this.list.map((s) => s.id));
    const added = items.filter((s) => !known.has(s.id));
    this.list = items;
    if (added.length) {
      this.fresh = true;
      buzz(90);
      if (document.hidden) {
        void background.alert('Подсистемы', `Ведущий показал: ${added.map((s) => s.name).join(', ')}`);
      }
    }
  }

  markRead(): void {
    this.fresh = false;
  }

  clear(): void {
    this.list = [];
    this.fresh = false;
  }
}

export const subsystems = new SubsystemsStore();
