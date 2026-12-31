import type { RollInput, RollPreview } from '@lodge/core';
import type { PhoneGmRollAsk, PhoneRollPrefs, PhoneRollPreview } from '@lodge/sync';
import type { WaitingRollItem, WaitingRollsState } from '../shared/types';

export interface PhoneRollBridge {
  onlineDeviceForActor(actorId: string): { deviceId: string; deviceName: string } | null;
  rollPrefsForActor?(actorId: string): PhoneRollPrefs | null;
  sendGmRollAsk(deviceId: string, ask: PhoneGmRollAsk): void;
  sendGmRollCancel(deviceId: string, askId: string, reason: 'overridden' | 'completed' | 'cancelled'): void;
  sendGmRollResult?: (deviceId: string, msg: Extract<import('@lodge/sync').ServerMessage, { t: 'gm-roll-result' }>) => void;
  askChoice?(deviceId: string, id: string, question: import('@lodge/core').ChoiceQuestion): boolean;
  cancelChoice?(deviceId: string, id: string, reason?: string): void;
  maskPreview(
    preview: RollPreview,
    actorId: string,
    targetIds?: string[],
    opts?: { dcEditable?: boolean; forceSecret?: boolean; showMapPicker?: boolean; map?: 0 | 1 | 2 },
  ): PhoneRollPreview;
}

export type PhoneAskDecision = RollInput | null | 'override' | 'abort';

interface PendingEntry {
  askId: string;
  deviceId: string;
  actorId: string;
  ask: PhoneGmRollAsk;
  item: WaitingRollItem;
  settled: boolean;
  resolving: boolean;
  onAnswer?: (askId: string, actorId: string, input: RollInput) => Promise<string | void> | string | void;
  resolve: (decision: PhoneAskDecision) => void;
}

/**
 * Координатор встречных бросков на телефоны (спасброски, инициатива, восстановление, недуги).
 * Позволяет разослать просьбы сразу всем онлайн-игрокам, показывать Ведущему живой статус ожидания
 * и мгновенно перехватить любой бросок («Бросить за игрока») или обработать обрыв связи.
 */
export class PendingPhoneRolls {
  private entries = new Map<string, PendingEntry>();
  private activeTitle = '';
  private nextAsk = 1;
  onExternalAnswer: ((askId: string, deviceId: string, input: RollInput | null) => boolean) | null = null;

  constructor(
    private readonly getBridge: () => PhoneRollBridge | null,
    private readonly onStateChange: (state: WaitingRollsState | null) => void,
  ) {}

  newAskId(prefix = 'ask'): string {
    return `${prefix}-${Date.now().toString(36)}-${this.nextAsk++}`;
  }

  state(): WaitingRollsState | null {
    if (!this.entries.size) return null;
    return {
      title: this.activeTitle,
      items: [...this.entries.values()].map((entry) => ({ ...entry.item })),
    };
  }

  private emit(): void {
    this.onStateChange(this.state());
  }

  async waitForBatch(
    title: string,
    requests: {
      askId: string;
      deviceId: string;
      actorId: string;
      actorName: string;
      kind: WaitingRollItem['kind'];
      label: string;
      ask: PhoneGmRollAsk;
    }[],
    options?: {
      onAnswer?: (askId: string, actorId: string, input: RollInput) => Promise<string | void> | string | void;
    },
  ): Promise<Map<string, PhoneAskDecision>> {
    const bridge = this.getBridge();
    const results = new Map<string, PhoneAskDecision>();
    if (!bridge || !requests.length) return results;

    this.activeTitle = title;
    const promises: Promise<void>[] = [];

    for (const req of requests) {
      const item: WaitingRollItem = {
        askId: req.askId,
        actorId: req.actorId,
        actorName: req.actorName,
        kind: req.kind,
        label: req.label,
        status: 'waiting',
      };
      const promise = new Promise<void>((resolveDone) => {
        const entry: PendingEntry = {
          askId: req.askId,
          deviceId: req.deviceId,
          actorId: req.actorId,
          ask: req.ask,
          item,
          settled: false,
          resolving: false,
          onAnswer: options?.onAnswer,
          resolve: (decision) => {
            if (entry.settled) return;
            entry.settled = true;
            results.set(req.actorId, decision);
            resolveDone();
          },
        };
        this.entries.set(req.askId, entry);
      });
      promises.push(promise);
    }

    this.emit();
    for (const req of requests) {
      bridge.sendGmRollAsk(req.deviceId, req.ask);
    }

    await Promise.all(promises);
    for (const req of requests) {
      this.entries.delete(req.askId);
    }
    if (!this.entries.size) this.activeTitle = '';
    this.emit();
    return results;
  }

  answer(askId: string, deviceId: string, input: RollInput | null): boolean {
    if (this.onExternalAnswer?.(askId, deviceId, input)) return true;
    const entry = this.entries.get(askId);
    if (!entry || entry.settled || entry.resolving) return false;
    if (entry.deviceId && deviceId && entry.deviceId !== deviceId) return false;
    if (input === null) {
      entry.item.status = 'cancelled';
      entry.item.summary = 'отмена на телефоне';
      this.emit();
      return true;
    }
    entry.item.status = 'done';
    entry.item.summary = input.dice?.length ? `кубик: ${input.dice.join(', ')}` : 'автобросок';
    if (entry.onAnswer) {
      entry.resolving = true;
      this.emit();
      void Promise.resolve(entry.onAnswer(entry.askId, entry.actorId, input))
        .then((summary) => {
          if (typeof summary === 'string' && summary) {
            entry.item.summary = summary;
            this.emit();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          entry.resolving = false;
          entry.resolve(input);
        });
      return true;
    }
    this.emit();
    entry.resolve(input);
    return true;
  }

  resend(askId: string): boolean {
    const entry = this.entries.get(askId);
    if (!entry || entry.settled || entry.resolving) return false;
    const bridge = this.getBridge();
    if (!bridge) return false;
    const online = bridge.onlineDeviceForActor(entry.actorId);
    if (!online) return false;
    entry.deviceId = online.deviceId;
    entry.item.status = 'waiting';
    entry.item.summary = undefined;
    bridge.sendGmRollAsk(online.deviceId, entry.ask);
    this.emit();
    return true;
  }

  skip(askId: string): void {
    const entry = this.entries.get(askId);
    if (!entry || entry.settled || entry.resolving) return;
    entry.item.status = 'done';
    entry.item.summary = 'пропущено';
    this.getBridge()?.sendGmRollCancel(entry.deviceId, askId, 'cancelled');
    this.emit();
    entry.resolve(null);
  }

  override(askId: string): void {
    const entry = this.entries.get(askId);
    if (!entry || entry.settled || entry.resolving) return;
    entry.item.status = 'overridden';
    entry.item.summary = 'бросает Ведущий';
    this.getBridge()?.sendGmRollCancel(entry.deviceId, askId, 'overridden');
    this.emit();
    entry.resolve('override');
  }

  overrideAll(): void {
    for (const [askId, entry] of this.entries) {
      if (!entry.settled && !entry.resolving) this.override(askId);
      else void askId;
    }
  }

  cancelForDevice(deviceId: string): void {
    for (const [askId, entry] of this.entries) {
      if (entry.deviceId === deviceId && !entry.settled && !entry.resolving) {
        entry.item.status = 'overridden';
        entry.item.summary = 'связь прервана — бросает Ведущий';
        entry.resolve('override');
        void askId;
      }
    }
    this.emit();
  }

  cancelAll(): void {
    const bridge = this.getBridge();
    for (const [askId, entry] of this.entries) {
      if (!entry.settled) {
        bridge?.sendGmRollCancel(entry.deviceId, askId, 'cancelled');
        entry.resolve('override');
      }
    }
    this.entries.clear();
    this.activeTitle = '';
    this.emit();
  }

  /** Полностью отменяет все ожидающие броски без перехвата Ведущим (возвращает 'abort' для отката изменений). */
  abortAll(): void {
    const bridge = this.getBridge();
    for (const [askId, entry] of this.entries) {
      if (!entry.settled) {
        bridge?.sendGmRollCancel(entry.deviceId, askId, 'cancelled');
        entry.resolve('abort');
      }
    }
    this.entries.clear();
    this.activeTitle = '';
    this.emit();
  }
}
