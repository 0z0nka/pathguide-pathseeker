import type { EngineCommand } from '@lodge/core';
import { applySourceDiff, diffIsEmpty, sourceDiff, sourceHash } from '@lodge/sync';
import { newCharacterId } from './characters';
import { characters } from './characters-db';
import { connection, type SyncMessage } from './connection.svelte';
import { log } from './diagnostics';
import { game } from './game.svelte';
import { workshop, type HeroLink } from './workshop.svelte';

/**
 * Синхронизация героя с Ложей (протокол 4).
 *
 * Лист, который Ведущий показывает телефону, сам сохраняется в «Героях» с подписью кампании (п. 12) — одной
 * записью на персонажа кампании. Дальше Ложа и телефон держат две одинаковые копии:
 *  - на связи правка на листе («Лист») уходит Ложе той же командой, что у Ведущего, а правка героя
 *    в «Героях» (конструктор, его лист) — разницей данных; Ложа меняет персонажа и присылает разницу обратно;
 *  - без связи меняется копия на телефоне; при встрече копии сравниваются по отпечатку, и если они разные,
 *    Ведущий выбирает, какую оставить (пока он выбирает, менять персонажа нельзя).
 */
type Json = Record<string, unknown>;

const LINKS_KEY = 'pathseeker.heroLinks';
const COMMAND_TIMEOUT_MS = 10_000;
export const WAIT_TEXT = 'Ведущий выбирает, какую версию персонажа оставить: пока менять его нельзя.';

/** none — Ложа не показывает лист (или нет связи); linking — копии сверяются; ok — одинаковы; wait — разошлись. */
export type HeroSyncState = 'none' | 'linking' | 'ok' | 'wait';

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

function readLinks(): Record<string, HeroLink> {
  try {
    const parsed = JSON.parse(localStorage.getItem(LINKS_KEY) ?? '{}') as unknown;
    return isObject(parsed) ? (parsed as Record<string, HeroLink>) : {};
  } catch {
    return {};
  }
}

/** Копия персонажа кампании для «Героев»: свой номер на телефоне, свободный архетип — как в кампании. */
export function heroCopy(actor: Json, ownId: string, freeArchetype: boolean): Json {
  const data = structuredClone(actor);
  data['_id'] = ownId;
  const flags = isObject(data['flags']) ? data['flags'] : {};
  const lodge = isObject(flags['lodge']) ? { ...flags['lodge'] } : {};
  delete lodge['phoneOrigin'];
  lodge['freeArchetype'] = freeArchetype;
  data['flags'] = { ...flags, lodge };
  return data;
}

/** Имя, уровень и подпись героя — без движка правил: «Жрец 5». */
export function heroBrief(data: Json): { name: string; level: number; summary: string; img: string | null } {
  const items = Array.isArray(data['items']) ? (data['items'] as unknown[]).filter(isObject) : [];
  const system = isObject(data['system']) ? data['system'] : {};
  const details = isObject(system['details']) ? system['details'] : {};
  const level = Math.max(1, Math.trunc(Number((isObject(details['level']) ? details['level']['value'] : null) ?? 1)) || 1);
  const cls = items.find((item) => item['type'] === 'class')?.['name'];
  return { name: String(data['name'] ?? 'Персонаж'), level, summary: cls ? `${String(cls)} ${level}` : '', img: typeof data['img'] === 'string' ? data['img'] : null };
}

class HeroSync {
  /** Герои, связанные с персонажами кампаний: номер героя → откуда он. */
  links = $state<Record<string, HeroLink>>(readLinks());
  state = $state<HeroSyncState>('none');
  /** Персонаж кампании, которого показывает Ложа, и его герой на телефоне. */
  actorId = $state<string | null>(null);
  ownId = $state<string | null>(null);
  /** Что сказать игроку: «Ведущий оставил версию из Ложи». */
  notice = $state('');
  error = $state('');
  lastNote = $state('');
  /** Сколько правок листа ждут ответа Ложи. */
  pending = $state(0);

  private nextReq = 1;
  private readonly waiters = new Map<number, (answer: { ok: boolean; error?: string; note?: string }) => void>();
  onSustainSavePrompt: ((actorId: string, prompt: NonNullable<Extract<SyncMessage, { t: 'command' }>['sustainSavePrompt']>) => void) | null = null;
  onOpenSpellCard: ((card: { uuid: string; rank: number | null }) => void) | null = null;
  private queue: Promise<void> = Promise.resolve();
  private syncedSession = 0;

  constructor() {
    connection.onSync = (message) => this.enqueue(() => this.handle(message));
    connection.onBinding = () => this.enqueue(() => this.start());
    connection.onLost = () => this.lost();
    workshop.linkOf = (ownId) => this.links[ownId] ?? null;
    workshop.editBlock = (ownId) => (this.state === 'wait' && this.ownId === ownId ? WAIT_TEXT : null);
    workshop.onPersist = (ownId, before, after) => this.changed(ownId, before, after);
    workshop.onRemove = (ownId) => this.unlink(ownId);
  }

  /** Герой этого телефона для персонажа кампании; null — такого нет. */
  heroFor(actorId: string | null | undefined, lodgeId = connection.lodgeId): string | null {
    if (!actorId || !lodgeId) return null;
    for (const [ownId, link] of Object.entries(this.links)) if (link.lodgeId === lodgeId && link.actorId === actorId) return ownId;
    return null;
  }

  /** Герой того персонажа, чей лист показывает Ложа (и без связи — последний показанный). */
  get currentOwn(): string | null {
    return this.heroFor(game.binding?.actor?.id);
  }

  /** Без связи лист показывает копию героя на телефоне, как только её открыли для правки. */
  get localSheet(): { sheet: typeof workshop.sheet; links: typeof workshop.links } | null {
    const own = this.currentOwn;
    if (connection.status === 'online' || !own || workshop.openId !== own || !workshop.sheet) return null;
    return { sheet: workshop.sheet, links: workshop.links };
  }

  /** Лист сейчас менять нельзя: Ведущий выбирает версию. */
  get locked(): boolean {
    return this.state === 'wait' && connection.status === 'online';
  }

  private enqueue(job: () => Promise<void>): void {
    this.queue = this.queue.then(job).catch((error: Error) => {
      this.error = error.message;
      log.add('error', `Синхронизация героя: ${error.message}`);
    });
  }

  private saveLinks(): void {
    try {
      localStorage.setItem(LINKS_KEY, JSON.stringify(this.links));
    } catch {
      // не сохранилось — до перезапуска всё равно действует
    }
  }

  private setLink(ownId: string, actorId: string, campaign: string): void {
    const lodgeId = connection.lodgeId;
    if (!lodgeId) return;
    const next: Record<string, HeroLink> = {};
    // Один герой — один персонаж кампании: прежняя связь этого персонажа с другим героем снимается.
    for (const [id, link] of Object.entries(this.links)) if (id !== ownId && !(link.lodgeId === lodgeId && link.actorId === actorId)) next[id] = link;
    next[ownId] = { lodgeId, lodgeName: connection.savedLodgeName, actorId, campaign: campaign || this.links[ownId]?.campaign || '', at: Date.now() };
    this.links = next;
    this.saveLinks();
  }

  unlink(ownId: string): void {
    if (!this.links[ownId]) return;
    const next = { ...this.links };
    delete next[ownId];
    this.links = next;
    this.saveLinks();
    if (this.ownId === ownId) this.ownId = null;
  }

  private lost(): void {
    for (const resolve of this.waiters.values()) resolve({ ok: false, error: 'Связь с Ложей оборвалась — правка не дошла.' });
    this.waiters.clear();
    this.pending = 0;
    this.state = 'none';
    this.error = '';
    this.syncedSession = 0;
  }

  /**
   * Ложа назвала, чей лист показывает (после каждого подключения и при смене привязки): какая копия у телефона.
   * Копии нет — Ложа пришлёт персонажа целиком (п. 12); есть — сверка по отпечатку (п. 14).
   */
  private async start(): Promise<void> {
    const actor = game.binding?.actor ?? null;
    if (!actor) {
      // Ведущий отвязал телефон: герой остаётся в «Героях» и дальше меняется только здесь.
      this.state = 'none';
      this.actorId = null;
      this.ownId = null;
      this.syncedSession = 0;
      return;
    }
    // Ложа шлёт привязку, только начав связь копий заново (подключение, смена персонажа или кампании),
    // либо при обновлении списка/имён спутников в той же сессии — в этом случае повторная сверка не нужна.
    if (connection.status !== 'online' || !connection.lodgeId) return;
    if (connection.session === this.syncedSession && this.actorId === actor.id && (this.state === 'ok' || this.state === 'linking')) return;
    this.syncedSession = connection.session;
    this.actorId = actor.id;
    this.error = '';
    let ownId = this.heroFor(actor.id) ?? game.binding?.own?.ownId ?? null;
    const data = ownId ? await characters.load(ownId) : null;
    if (ownId && !data) {
      this.unlink(ownId);
      ownId = null;
    }
    if (ownId) this.setLink(ownId, actor.id, game.binding?.campaign?.name ?? '');
    this.ownId = ownId;
    this.state = 'linking';
    connection.sendMessage({ t: 'sync', actorId: actor.id, ownId, hash: data ? sourceHash(data) : null });
    log.add('info', ownId ? `Сверяю героя «${actor.name}» с Ложей` : `Прошу у Ложи «${actor.name}» — сохранить в «Героях»`);
  }

  private async handle(message: SyncMessage): Promise<void> {
    if (message.t === 'command') {
      const resolve = this.waiters.get(message.req);
      if (resolve) {
        this.waiters.delete(message.req);
        resolve({ ok: message.ok, ...(message.error ? { error: message.error } : {}), ...(message.note ? { note: message.note } : {}) });
      }
      if (message.ok && message.sustainSavePrompt && this.onSustainSavePrompt) {
        const aid = game.actorId ?? game.binding?.actor?.id;
        if (aid) this.onSustainSavePrompt(aid, message.sustainSavePrompt);
      }
      if (message.ok && message.openSpellCard && this.onOpenSpellCard) {
        this.onOpenSpellCard(message.openSpellCard);
      }
      return;
    }
    if (message.actorId !== game.binding?.actor?.id) return;
    switch (message.t) {
      case 'sync-state':
        this.state = message.state;
        if (message.message) this.notice = message.message;
        if (message.state === 'ok') this.error = '';
        return;
      case 'want-full': {
        // Копии разошлись: Ведущему нужна версия телефона, чтобы показать отличия и дать выбрать.
        this.state = 'wait';
        const data = this.ownId ? await characters.load(this.ownId) : null;
        if (this.ownId && data) connection.sendMessage({ t: 'full', actorId: message.actorId, ownId: this.ownId, actor: data });
        log.add('info', 'Копии героя в Ложе и на телефоне различаются — выбирает Ведущий');
        return;
      }
      case 'actor-source':
        await this.adopt(message);
        return;
      case 'actor-diff':
        await this.patch(message);
        return;
    }
  }

  /** Персонаж кампании целиком: новый герой в «Героях» или замена копии (Ведущий выбрал версию Ложи). */
  private async adopt(message: Extract<SyncMessage, { t: 'actor-source' }>): Promise<void> {
    if (!connection.lodgeId) return;
    const known = message.ownId ? (await characters.list()).find((item) => item.id === message.ownId) : undefined;
    const fresh = !known;
    const ownId = known?.id ?? newCharacterId();
    const data = heroCopy(message.actor, ownId, message.freeArchetype);
    await characters.save({ ...heroBrief(data), id: ownId, origin: known?.origin ?? 'lodge' }, data);
    this.setLink(ownId, message.actorId, message.campaign);
    this.ownId = ownId;
    this.state = 'ok';
    this.error = '';
    if (message.ownId !== ownId) connection.sendMessage({ t: 'link', actorId: message.actorId, ownId });
    if (sourceHash(data) !== message.hash) log.add('warn', 'Отпечаток героя не совпал с присланным Ложей');
    await workshop.reload(ownId, data);
    void workshop.refresh();
    if (fresh) {
      this.notice = `«${String(data['name'] ?? 'Персонаж')}» сохранён в «Героях»${message.campaign ? ` — из кампании «${message.campaign}»` : ''}.`;
      log.add('info', `Герой «${String(data['name'] ?? '')}» сохранён из Ложи`);
    }
  }

  /** Ведущий изменил персонажа: разница ложится на копию телефона; не сошлось — просим копию целиком. */
  private async patch(message: Extract<SyncMessage, { t: 'actor-diff' }>): Promise<void> {
    const ownId = this.ownId;
    if (!ownId || this.state !== 'ok') return;
    const data = await characters.load(ownId);
    if (!data) {
      this.unlink(ownId);
      this.state = 'linking';
      connection.sendMessage({ t: 'sync', actorId: message.actorId, ownId: null, hash: null });
      return;
    }
    const next = applySourceDiff(data, message.diff);
    const origin = (await characters.list()).find((item) => item.id === ownId)?.origin ?? 'lodge';
    await characters.save({ ...heroBrief(next), id: ownId, origin }, next);
    if (sourceHash(next) !== message.hash) {
      log.add('warn', 'Копия героя не сошлась с Ложей после правки — прошу её целиком');
      this.state = 'linking';
      connection.sendMessage({ t: 'sync', actorId: message.actorId, ownId, hash: null });
      return;
    }
    await workshop.reload(ownId, next);
  }

  /** Герой изменился на телефоне (конструктор, его лист): на связи — разница в Ложу, без связи — сверится при встрече. */
  private changed(ownId: string, before: Json, after: Json): void {
    const link = this.links[ownId];
    if (!link) return;
    const live = connection.status === 'online' && this.state === 'ok' && this.ownId === ownId && link.lodgeId === connection.lodgeId && game.binding?.actor?.id === link.actorId;
    if (!live) return;
    const diff = sourceDiff(before, after);
    if (diffIsEmpty(diff)) return;
    connection.sendMessage({ t: 'actor-diff', actorId: link.actorId, diff, hash: sourceHash(after) });
  }

  /**
   * Правка на листе от Ведущего : на связи — та же команда, что у Ведущего, Ложа меняет персонажа;
   * без связи — правка ложится в копию героя на телефоне.
   */
  async command(command: EngineCommand, targetActorId: string | null = null): Promise<boolean> {
    this.error = '';
    this.lastNote = '';
    if (this.locked) {
      this.error = WAIT_TEXT;
      return false;
    }
    const actorId = targetActorId ?? game.actorId ?? game.binding?.actor?.id ?? null;
    if (actorId && connection.status === 'online') {
      const req = this.nextReq++;
      const answer = new Promise<{ ok: boolean; error?: string; note?: string }>((resolve) => {
        this.waiters.set(req, resolve);
        const arm = (ms: number): void => {
          setTimeout(() => {
            if (!this.waiters.has(req)) return;
            if (connection.pendingChoice) {
              arm(5_000);
              return;
            }
            if (this.waiters.delete(req)) resolve({ ok: false, error: 'Ложа не ответила — попробуй ещё раз.' });
          }, ms);
        };
        arm(COMMAND_TIMEOUT_MS);
      });
      if (!connection.sendMessage({ t: 'command', req, actorId, command })) {
        this.waiters.delete(req);
        this.error = 'Нет связи с Ложей.';
        return false;
      }
      this.pending++;
      const result = await answer;
      this.pending = Math.max(0, this.pending - 1);
      if (!result.ok) this.error = result.error ?? 'Не получилось';
      else if (result.note) this.lastNote = result.note;
      return result.ok;
    }
    if (targetActorId && game.binding?.actor?.id && targetActorId !== game.binding.actor.id) {
      this.error = 'Нет связи с Ложей: правки спутника доступны только при подключении.';
      return false;
    }
    const ownId = this.currentOwn;
    if (!ownId) {
      this.error = 'Нет связи с Ложей, а копии этого персонажа в «Героях» нет — правку некуда записать.';
      return false;
    }
    if (!(await workshop.ensureOpen(ownId)) || !(await workshop.sheetCommand(command))) {
      this.error = workshop.error;
      return false;
    }
    this.lastNote = workshop.lastNote;
    return true;
  }
}

export const heroSync = new HeroSync();
