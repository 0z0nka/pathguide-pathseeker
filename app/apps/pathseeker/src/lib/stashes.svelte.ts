import type { PhoneStash, ServerMessage } from '@lodge/sync';
import { buzz } from './device';
import { connection } from './connection.svelte';
import { background } from './native';

/**
 * Добыча и торговцы, которых Ведущий показал персонажу:
 * в нижнем меню появляется «Добыча» или «Лавка», новое показанное — вибрацией и уведомлением.
 * «Забрать», «Купить», «Продать» — просьбы к Ложе; кто нажал первым, тот и забрал.
 */
type Answer = { ok: boolean; error?: string; message?: string };

class Stashes {
  list = $state<PhoneStash[]>([]);
  /** Что-то новое показано, а вкладку ещё не открывали. */
  fresh = $state(false);
  busy = $state(false);
  message = $state('');
  error = $state('');

  private nextReq = 1;
  private readonly waiters = new Map<number, (answer: Answer) => void>();

  constructor() {
    connection.onStash = (message) => this.handle(message);
  }

  private handle(message: Extract<ServerMessage, { t: 'stashes' | 'stash-result' }>): void {
    if (message.t === 'stash-result') {
      const resolve = this.waiters.get(message.req);
      if (resolve) {
        this.waiters.delete(message.req);
        resolve({ ok: message.ok, ...(message.error ? { error: message.error } : {}), ...(message.message ? { message: message.message } : {}) });
      }
      return;
    }
    const known = new Set(this.list.map((stash) => stash.id));
    const added = message.stashes.filter((stash) => !known.has(stash.id));
    this.list = message.stashes;
    if (added.length) {
      this.fresh = true;
      buzz(90);
      if (document.hidden) void background.alert(added[0]!.kind === 'merchant' ? 'Лавка' : 'Добыча', `Ведущий показал: ${added.map((stash) => stash.name).join(', ')}`);
    }
  }

  /** Забрать, купить, продать. */
  async request(
    action: 'take' | 'buy' | 'sell',
    stashId: string,
    part: { itemId?: string; pileId?: string; quantity?: number; coins?: { pp?: number; gp?: number; sp?: number; cp?: number } },
  ): Promise<boolean> {
    this.error = '';
    this.message = '';
    const req = this.nextReq++;
    const answer = new Promise<Answer>((resolve) => {
      this.waiters.set(req, resolve);
      setTimeout(() => {
        if (this.waiters.delete(req)) resolve({ ok: false, error: 'Ложа не ответила — попробуй ещё раз.' });
      }, 10_000);
    });
    if (!connection.sendMessage({ t: 'stash', req, action, stashId, ...part })) {
      this.waiters.delete(req);
      this.error = 'Нет связи с Ложей.';
      return false;
    }
    this.busy = true;
    const result = await answer;
    this.busy = false;
    if (result.ok) this.message = result.message ?? 'Готово';
    else this.error = result.error ?? 'Не получилось';
    return result.ok;
  }

  /** Отключились или Ложа другая — показанное пропадает. */
  clear(): void {
    this.list = [];
    this.fresh = false;
    for (const resolve of this.waiters.values()) resolve({ ok: false, error: 'Связь с Ложей оборвалась.' });
    this.waiters.clear();
  }
}

export const stashes = new Stashes();
