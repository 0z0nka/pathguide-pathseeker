import { applyPatch, patchPlaces, type ClockView, type PhoneBinding, type PhoneCard, type PhoneCombat, type PhoneEvent, type PhoneLabels, type PhoneReactionReminder, type PhoneRollPrefs, type PhoneSustainReminder, type PhoneTargetOption, type ServerMessage, type SheetView } from '@lodge/sync';
import { log } from './diagnostics';

const SNAPSHOT_KEY = 'pathseeker.snapshot';
const CARDS_KEY = 'pathseeker.cards';
const SETTINGS_KEY = 'pathseeker.settings';
/** Сколько открытых карточек помнить без связи. */
const CARDS_KEPT = 80;

type Links = Record<string, PhoneCard['links'][string]>;

/** Что показывает телефон, — последнее, что прислала Ложа. Переживает обрыв связи и перезапуск. */
interface SheetCacheEntry {
  view: SheetView;
  rev: number;
  links: Links;
}

interface Snapshot {
  lodgeId: string | null;
  binding: PhoneBinding | null;
  sheet: SheetView | null;
  actorId: string | null;
  rev: number;
  links: Links;
  sheets?: Record<string, SheetCacheEntry>;
  combat: PhoneCombat | null;
  journal: PhoneEvent[];
  clock: ClockView | null;
  labels: PhoneLabels | null;
  labelsVersion: string | null;
  savedAt: number;
}

export interface PhoneSettings {
  /** Вибрировать, когда Ведущий меняет лист. */
  vibrate: boolean;
  /** Оповещать «Твой ход» и «Ты следующий», когда приложение свёрнуто. */
  turnAlerts: boolean;
  /** Бросать обычные проверки/атаки/урон сразу без окна ввода. */
  autoRoll: boolean;
  /** Автоматически кидать чистую проверку прекращения продолжительного урона (в конце хода). */
  autoPersistentRecovery: boolean;
  /** Автоматически кидать чистую проверку восстановления «При смерти» (в начале хода). */
  autoDyingRecovery: boolean;
  /** Ронять предметы из рук при потере сознания (часть 10.3). */
  dropHeldOnUnconscious: boolean;
  /** Показывать всплывающее напоминание о поддержании заклинания в начале хода. */
  sustainReminders: boolean;
  /** Учёт боеприпасов и перезарядки (по умолчанию выключен). */
  trackAmmoReload: boolean;
  /** Блокировать выстрел без патронов и перезарядки (под-настройка). */
  strictAmmoReload: boolean;
  /** Оставлять потраченные бомбы в списке с количеством 0 шт. */
  keepSpentBombs: boolean;
  /** Автоматически тратить свитки, палочки и посохи при сотворении заклинания с предмета. */
  autoSpendItemSpells: boolean;
}

/** Что произошло: от этого зависит вибрация и оповещения. */
export interface GameSignal {
  sheetChanged?: string[];
  yourTurn?: boolean;
  youNext?: boolean;
}

/**
 * Состояние игры на телефоне. Ложа всё считает — здесь только хранится и раскладывается по экранам.
 * Места, которые изменились, отмечаются временем: экран подсвечивает их на секунду.
 */
class Game {
  binding = $state<PhoneBinding | null>(null);
  sheet = $state<SheetView | null>(null);
  /** Лист основного привязанного героя (даже если сейчас открыт лист фамильяра или спутника). */
  mainSheet = $state<SheetView | null>(null);
  links = $state<Links>({});
  combat = $state<PhoneCombat | null>(null);
  journal = $state<PhoneEvent[]>([]);
  clock = $state<ClockView | null>(null);
  labels = $state<PhoneLabels | null>(null);
  /** Активные напоминания о сработавших реакциях / свободных действиях. */
  reactionReminders = $state<PhoneReactionReminder[]>([]);
  /** Напоминания в начале хода о поддержании заклинаний. */
  sustainReminders = $state<PhoneSustainReminder[]>([]);
  /** Место листа → когда оно изменилось: «hp», «skills.5». */
  fresh = $state<Record<string, number>>({});
  /** Когда пришли последние данные (для «показано на …» без связи). */
  savedAt = $state(0);
  settings = $state<PhoneSettings>(loadSettings());
  /** Вызывается при изменении настроек чистых проверок хода: связь сразу сообщает об этом Ложе. */
  onRollPrefsChange: ((prefs: PhoneRollPrefs) => void) | null = null;

  get rollPrefs(): PhoneRollPrefs {
    return {
      autoPersistentRecovery: this.settings.autoPersistentRecovery,
      autoDyingRecovery: this.settings.autoDyingRecovery,
      dropHeldOnUnconscious: this.settings.dropHeldOnUnconscious,
      sustainReminders: this.settings.sustainReminders,
      trackAmmoReload: this.settings.trackAmmoReload,
      strictAmmoReload: this.settings.strictAmmoReload,
      keepSpentBombs: this.settings.keepSpentBombs,
      autoSpendItemSpells: this.settings.autoSpendItemSpells,
    };
  }

  actorId = $state<string | null>(null);
  /** Независимо выбранные цели на телефоне (первая — основная, остальные — дополнительные). */
  targets = $state<string[]>([]);
  private lodgeId: string | null = null;
  private rev = 0;
  private labelsVersion: string | null = null;
  private sheets = new Map<string, SheetCacheEntry>();
  private cards = new Map<string, PhoneCard>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.load();
  }

  /** Что сказать Ложе в приветствии: какой лист уже есть, какие подписи. */
  get known(): { sheet: { actorId: string; rev: number } | null; labelsVersion: string | null } {
    const mainId = this.binding?.actor?.id ?? this.actorId;
    const entry = mainId ? this.sheets.get(mainId) : null;
    if (mainId && entry) return { sheet: { actorId: mainId, rev: entry.rev }, labelsVersion: this.labelsVersion };
    return { sheet: this.actorId && this.sheet ? { actorId: this.actorId, rev: this.rev } : null, labelsVersion: this.labelsVersion };
  }

  addReactionReminder(reminder: PhoneReactionReminder): void {
    if (this.reactionReminders.some((r) => r.id === reminder.id)) return;
    this.reactionReminders = [...this.reactionReminders.slice(-4), reminder];
  }

  dismissReactionReminder(id: string): void {
    this.reactionReminders = this.reactionReminders.filter((r) => r.id !== id);
  }

  clearReactionRemindersForActor(actorId: string): void {
    this.reactionReminders = this.reactionReminders.filter((r) => r.actorId !== actorId || r.freeAction);
  }

  addSustainReminder(reminder: PhoneSustainReminder): void {
    this.sustainReminders = [...this.sustainReminders.filter((r) => r.actorId !== reminder.actorId), reminder];
  }

  dismissSustainReminder(actorId: string): void {
    this.sustainReminders = this.sustainReminders.filter((r) => r.actorId !== actorId);
  }

  removeSpellFromSustainReminder(actorId: string, spellId: string): void {
    this.sustainReminders = this.sustainReminders
      .map((r) => (r.actorId === actorId ? { ...r, spells: r.spells.filter((s) => s.spellId !== spellId) } : r))
      .filter((r) => r.spells.length > 0);
  }

  /** Подключились к другой Ложе — всё прежнее забываем. */
  setLodge(lodgeId: string): void {
    if (this.lodgeId && this.lodgeId !== lodgeId) this.reset();
    this.lodgeId = lodgeId;
  }

  /** Переключить отображаемый лист между персонажем и его спутниками. */
  selectActor(actorId: string): boolean {
    const entry = this.sheets.get(actorId);
    if (!entry) return false;
    this.activate(actorId, entry);
    this.saveSoon();
    return true;
  }

  /** Доступные для выбора цели (из боя + группа). */
  get targetOptions(): { enemies: PhoneTargetOption[]; allies: PhoneTargetOption[] } {
    const map = new Map<string, PhoneTargetOption>();
    for (const c of this.combat?.combatants ?? []) {
      const aid = c.actorId || c.id;
      if (!aid) continue;
      const alliance = c.alliance ?? (c.side === 'party' ? 'party' : c.side === 'enemy' ? 'opposition' : null);
      map.set(aid, {
        id: aid,
        name: c.name,
        img: c.img,
        alliance,
        dead: c.defeated,
        inCombat: true,
      });
    }
    for (const p of this.binding?.party ?? []) {
      if (!map.has(p.id)) {
        map.set(p.id, { ...p, inCombat: false });
      }
    }
    const all = [...map.values()];
    return {
      enemies: all.filter((item) => item.alliance === 'opposition' || (item.inCombat && item.alliance !== 'party')),
      allies: all.filter((item) => item.alliance === 'party'),
    };
  }

  targetName(actorId: string): string {
    const opts = this.targetOptions;
    return (
      opts.enemies.find((e) => e.id === actorId)?.name ??
      opts.allies.find((a) => a.id === actorId)?.name ??
      actorId
    );
  }

  setPrimaryTarget(actorId: string | null): void {
    if (!actorId) {
      this.targets = [];
      return;
    }
    this.targets = [actorId, ...this.targets.filter((id) => id !== actorId)];
  }

  toggleTarget(actorId: string): void {
    if (this.targets.includes(actorId)) {
      this.targets = this.targets.filter((id) => id !== actorId);
    } else {
      this.targets = [...this.targets, actorId];
    }
  }

  clearTargets(): void {
    this.targets = [];
  }

  private pruneTargets(): void {
    if (!this.targets.length) return;
    const valid = new Set([
      ...this.targetOptions.enemies.map((e) => e.id),
      ...this.targetOptions.allies.map((a) => a.id),
    ]);
    const filtered = this.targets.filter((id) => valid.has(id));
    if (filtered.length !== this.targets.length) this.targets = filtered;
  }

  private activate(actorId: string, entry: SheetCacheEntry): void {
    this.actorId = actorId;
    this.sheet = entry.view;
    this.rev = entry.rev;
    this.links = entry.links;
  }

  private syncMainSheet(): void {
    const mainId = this.binding?.actor?.id ?? null;
    this.mainSheet = mainId ? (this.sheets.get(mainId)?.view ?? (this.actorId === mainId ? this.sheet : null)) : this.sheet;
  }

  reset(): void {
    this.binding = null;
    this.sheet = null;
    this.mainSheet = null;
    this.links = {};
    this.combat = null;
    this.journal = [];
    this.clock = null;
    this.actorId = null;
    this.targets = [];
    this.rev = 0;
    this.lodgeId = null;
    this.sheets.clear();
    this.cards.clear();
    try {
      localStorage.removeItem(SNAPSHOT_KEY);
      localStorage.removeItem(CARDS_KEY);
    } catch {
      // нечего удалять
    }
  }

  /**
   * Сообщение Ложи. Возвращает, что произошло (для вибрации), или 'resync' — изменения не легли на лист
   * и нужно попросить его целиком.
   */
  handle(message: ServerMessage): GameSignal | 'resync' | null {
    switch (message.t) {
      case 'binding': {
        // Ведущий отвязал телефон или сменил кампанию: последний лист остаётся на экране, пока не придёт
        // другой (ответ 4) — игрок не теряет персонажа посреди игры.
        this.binding = message.binding;
        const allowed = new Set<string>([
          ...(message.binding.actor ? [message.binding.actor.id] : []),
          ...(message.binding.companions?.map((c) => c.id) ?? []),
        ]);
        if (allowed.size > 0) {
          for (const id of [...this.sheets.keys()]) {
            if (!allowed.has(id)) this.sheets.delete(id);
          }
          if (this.actorId && !allowed.has(this.actorId)) {
            const fallbackId = message.binding.actor?.id ?? null;
            const fallback = fallbackId ? this.sheets.get(fallbackId) : null;
            if (fallback && fallbackId) this.activate(fallbackId, fallback);
          }
        }
        this.syncMainSheet();
        this.saveSoon();
        return null;
      }
      case 'sheet': {
        const mainId = this.binding?.actor?.id ?? null;
        const companionIds = this.binding?.companions?.map((c) => c.id) ?? [];
        const keepingSelected =
          this.actorId !== null &&
          this.actorId !== message.actorId &&
          (this.actorId === mainId || companionIds.includes(this.actorId)) &&
          this.sheets.has(this.actorId);
        const prev = this.sheets.get(message.actorId);
        const changed = prev ? this.placesBetween(prev.view, message.view) : this.sheet && this.actorId === message.actorId ? this.placesBetween(this.sheet, message.view) : [];
        const entry: SheetCacheEntry = { view: message.view, rev: message.rev, links: message.links };
        this.sheets.set(message.actorId, entry);
        if (!keepingSelected) this.activate(message.actorId, entry);
        if (this.actorId === message.actorId) this.mark(changed);
        this.syncMainSheet();
        this.saveSoon();
        return this.actorId === message.actorId && changed.length ? { sheetChanged: changed } : null;
      }
      case 'sheet-same':
        return null;
      case 'sheet-patch': {
        const entry = this.sheets.get(message.actorId) ?? (this.actorId === message.actorId && this.sheet ? { view: this.sheet, rev: this.rev, links: this.links } : undefined);
        if (!entry || entry.rev !== message.base) return 'resync';
        let nextView: SheetView;
        try {
          nextView = applyPatch(entry.view, message.ops);
        } catch (error) {
          log.add('warn', `Изменения листа не легли: ${(error as Error).message}`);
          return 'resync';
        }
        const nextLinks = message.links ? { ...entry.links, ...message.links } : entry.links;
        const updated: SheetCacheEntry = { view: nextView, rev: message.rev, links: nextLinks };
        this.sheets.set(message.actorId, updated);
        if (this.actorId === message.actorId) {
          this.activate(message.actorId, updated);
          const places = patchPlaces(message.ops);
          this.mark(places);
          this.syncMainSheet();
          this.saveSoon();
          return { sheetChanged: places };
        }
        this.syncMainSheet();
        this.saveSoon();
        return null;
      }
      case 'combat': {
        const before = this.combat;
        this.combat = message.combat;
        this.pruneTargets();
        this.saveSoon();
        const yourTurn = Boolean(message.combat?.yourTurn) && !(before?.yourTurn && before.round === message.combat?.round);
        const youNext = Boolean(message.combat?.youNext) && !before?.youNext;
        return yourTurn || youNext ? { yourTurn, youNext } : null;
      }
      case 'journal':
        this.journal = message.events;
        this.saveSoon();
        return null;
      case 'journal-event': {
        const index = this.journal.findIndex((event) => event.id === message.event.id);
        if (index >= 0) this.journal[index] = message.event;
        else this.journal = [...this.journal, message.event].slice(-120);
        this.saveSoon();
        return null;
      }
      case 'journal-remove':
        this.journal = this.journal.filter((event) => event.id !== message.id);
        this.saveSoon();
        return null;
      case 'clock':
        this.clock = message.clock;
        this.saveSoon();
        return null;
      case 'labels':
        this.labels = message.labels;
        this.labelsVersion = message.version;
        this.saveSoon();
        return null;
    }
    return null;
  }

  // --- Карточки: с ноутбука по просьбе, потом — из памяти телефона ---

  cardKey(request: { itemId?: string; uuid?: string; rank?: number; actorId?: string }): string {
    return request.itemId
      ? `item:${request.actorId ?? this.actorId}:${request.itemId}${typeof request.rank === 'number' ? `@${request.rank}` : ''}`
      : `uuid:${request.uuid}`;
  }

  cachedCard(key: string): PhoneCard | null {
    return this.cards.get(key) ?? null;
  }

  rememberCard(key: string, card: PhoneCard): void {
    this.cards.delete(key);
    this.cards.set(key, card);
    while (this.cards.size > CARDS_KEPT) this.cards.delete(this.cards.keys().next().value!);
    try {
      localStorage.setItem(CARDS_KEY, JSON.stringify([...this.cards]));
    } catch {
      // память переполнена — карточки останутся до закрытия приложения
    }
  }

  // --- Настройки ---

  setSetting<K extends keyof PhoneSettings>(key: K, value: PhoneSettings[K]): void {
    this.settings = { ...this.settings, [key]: value };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // не сохранилось — действует до перезапуска
    }
    if (
      key === 'autoPersistentRecovery' ||
      key === 'autoDyingRecovery' ||
      key === 'dropHeldOnUnconscious' ||
      key === 'sustainReminders' ||
      key === 'trackAmmoReload' ||
      key === 'strictAmmoReload' ||
      key === 'keepSpentBombs' ||
      key === 'autoSpendItemSpells'
    ) {
      this.onRollPrefsChange?.(this.rollPrefs);
    }
  }

  // --- Подсветка ---

  private mark(places: string[]): void {
    if (!places.length) return;
    const now = Date.now();
    const next = { ...this.fresh };
    for (const place of places) next[place] = now;
    this.fresh = next;
  }

  /** Лист целиком пришёл заново: какие места отличаются от прежнего. */
  private placesBetween(before: SheetView, after: SheetView): string[] {
    const places: string[] = [];
    for (const key of Object.keys(after) as (keyof SheetView)[]) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) places.push(String(key));
    }
    return places;
  }

  // --- Сохранение на телефоне ---

  private saveSoon(): void {
    this.savedAt = Date.now();
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const sheets: Record<string, SheetCacheEntry> = {};
      for (const [id, entry] of this.sheets) sheets[id] = $state.snapshot(entry);
      const snapshot: Snapshot = {
        lodgeId: this.lodgeId,
        binding: this.binding,
        sheet: $state.snapshot(this.sheet),
        actorId: this.actorId,
        rev: this.rev,
        links: $state.snapshot(this.links),
        sheets,
        combat: $state.snapshot(this.combat),
        journal: $state.snapshot(this.journal),
        clock: this.clock,
        labels: $state.snapshot(this.labels),
        labelsVersion: this.labelsVersion,
        savedAt: this.savedAt,
      };
      try {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
      } catch (error) {
        log.add('warn', `Последнее состояние не сохранилось: ${(error as Error).message}`);
      }
    }, 400);
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Snapshot>;
        this.lodgeId = saved.lodgeId ?? null;
        this.binding = saved.binding ?? null;
        this.sheet = saved.sheet ?? null;
        this.actorId = saved.actorId ?? null;
        this.rev = saved.rev ?? 0;
        this.links = saved.links ?? {};
        this.sheets.clear();
        if (saved.sheets) {
          for (const [id, entry] of Object.entries(saved.sheets)) this.sheets.set(id, entry);
        } else if (this.actorId && this.sheet) {
          this.sheets.set(this.actorId, { view: this.sheet, rev: this.rev, links: this.links });
        }
        this.combat = saved.combat ?? null;
        this.journal = saved.journal ?? [];
        this.clock = saved.clock ?? null;
        this.labels = saved.labels ?? null;
        this.labelsVersion = saved.labelsVersion ?? null;
        this.savedAt = saved.savedAt ?? 0;
        this.syncMainSheet();
      }
      const cards = localStorage.getItem(CARDS_KEY);
      if (cards) this.cards = new Map(JSON.parse(cards) as [string, PhoneCard][]);
    } catch {
      // испорченное сохранение — начинаем с пустого, Ложа пришлёт всё заново
    }
  }
}

function loadSettings(): PhoneSettings {
  const defaults: PhoneSettings = {
    vibrate: true,
    turnAlerts: true,
    autoRoll: false,
    autoPersistentRecovery: true,
    autoDyingRecovery: true,
    dropHeldOnUnconscious: false,
    sustainReminders: true,
    trackAmmoReload: false,
    strictAmmoReload: false,
    keepSpentBombs: false,
    autoSpendItemSpells: true,
  };
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<PhoneSettings>) };
  } catch {
    return defaults;
  }
}

export const game = new Game();
