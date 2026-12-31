import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { BuildOption, ItemCustomizeInfo, ItemCustomizeInput } from '@lodge/core';
import type { DiagnosticLog, PhoneStash } from '@lodge/sync';
import type { ActionResult, CoinFields, StashEdit, StashView } from '../shared/types';
import type { CampaignStore } from './campaigns';
import type { EngineService } from './engine-service';

/**
 * Добыча и торговцы.
 *
 * У кампании сколько угодно контейнеров добычи («Сундук в склепе») и торговцев. Ведущий решает, кому их
 * показать: всем или выбранным персонажам. Игроки на телефоне забирают из добычи, покупают и продают
 * у торговца; Ведущий отдаёт сам («Отдать…»). Всё — по очереди: кто нажал первым, тот и забрал.
 * Каждый обмен — запись журнала с отменой: вещь и монеты возвращаются туда, откуда пришли.
 *
 * По правилам: покупка — по цене книги (или своей цене торговца), с разменом монет; продажа — за полцены,
 * сокровища (монеты, камни, предметы искусства) — по полной; у торговца есть «всё по полной цене».
 */
type Json = Record<string, unknown>;

interface StashItem {
  id: string;
  source: Json;
  /** null — у торговца «сколько угодно». */
  quantity: number | null;
  /** Своя цена торговца за пачку; null — как в книге. */
  price: CoinFields | null;
}

interface CoinPile {
  id: string;
  coins: CoinFields;
}

interface StashImage {
  id: string;
  img: string;
  visible?: boolean;
  visibleTo?: string[] | null;
}

interface Stash {
  id: string;
  kind: 'loot' | 'merchant' | 'image';
  name: string;
  shown: boolean;
  audience: 'all' | string[];
  fullPrice: boolean;
  items: StashItem[];
  piles: CoinPile[];
  images?: StashImage[];
}

/** Что вернуть в добычу или торговцу, если обмен отменят из журнала. */
type StashUndo = {
  stashId: string;
  returnItem?: StashItem;
  returnPile?: CoinPile;
  restock?: { itemId: string; quantity: number; fallbackItem?: StashItem };
  restockPile?: { pileId: string; coins: CoinFields };
  unsell?: { itemId: string; quantity: number };
};

const ZERO: CoinFields = { pp: 0, gp: 0, sp: 0, cp: 0 };
const RATE: Record<keyof CoinFields, number> = { pp: 1000, gp: 100, sp: 10, cp: 1 };
const LABEL: Record<keyof CoinFields, string> = { pp: 'пм', gp: 'зм', sp: 'см', cp: 'мм' };
const MAX_ITEMS = 300;
const MAX_IMAGES = 30;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const CAMPAIGN_ASSET_PREFIX = 'campaign-assets/';

export const copperOf = (coins: Partial<CoinFields>): number => (Object.keys(RATE) as (keyof CoinFields)[]).reduce((sum, key) => sum + Math.max(0, Math.trunc(Number(coins[key] ?? 0)) || 0) * RATE[key], 0);

/** Медные — в монеты покрупнее (без платины: её в сдаче не дают): 1234 → 12 зм 3 см 4 мм. */
export function coinsOfCopper(copper: number): CoinFields {
  const total = Math.max(0, Math.round(copper));
  return { pp: 0, gp: Math.floor(total / 100), sp: Math.floor((total % 100) / 10), cp: total % 10 };
}

export function coinText(coins: Partial<CoinFields>): string {
  const parts = (Object.keys(RATE) as (keyof CoinFields)[]).filter((key) => (Number(coins[key]) || 0) > 0).map((key) => `${Number(coins[key])} ${LABEL[key]}`);
  return parts.join(' ') || '0 мм';
}

const cleanCoins = (coins: Partial<CoinFields> | null | undefined): CoinFields => ({
  pp: Math.max(0, Math.trunc(Number(coins?.pp ?? 0)) || 0),
  gp: Math.max(0, Math.trunc(Number(coins?.gp ?? 0)) || 0),
  sp: Math.max(0, Math.trunc(Number(coins?.sp ?? 0)) || 0),
  cp: Math.max(0, Math.trunc(Number(coins?.cp ?? 0)) || 0),
});

const quantityOf = (source: Json): number => Math.max(1, Math.trunc(Number((source['system'] as Json | undefined)?.['quantity'] ?? 1)) || 1);

function withQuantity(source: Json, quantity: number): Json {
  const copy = structuredClone(source);
  copy['system'] = { ...((copy['system'] as Json | undefined) ?? {}), quantity };
  return copy;
}

/** Деление кучки монет на доли: каждое достоинство поровну, остаток — первой доле (вес монет не меняется). */
export function splitCoins(coins: CoinFields, parts: number): CoinFields[] {
  const count = Math.max(2, Math.min(10, Math.trunc(parts)));
  const shares: CoinFields[] = Array.from({ length: count }, () => ({ ...ZERO }));
  for (const key of Object.keys(RATE) as (keyof CoinFields)[]) {
    const each = Math.floor(coins[key] / count);
    shares.forEach((share, index) => (share[key] = each + (index === 0 ? coins[key] - each * count : 0)));
  }
  return shares.filter((share) => copperOf(share) > 0);
}

export class StashService {
  private list: Stash[] = [];
  private campaignId: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Добыча или торговцы изменились: окно Ведущего и телефоны обновляются. */
  onChanged: () => void = () => undefined;

  constructor(
    private readonly engine: EngineService,
    private readonly store: CampaignStore,
    private readonly log: DiagnosticLog,
  ) {
    engine.onStashUndo = (data) => this.serial(async () => this.undo(data as StashUndo));
  }

  /** Кампания сменилась — читаем её добычу заново. */
  private load(): Stash[] {
    const id = this.store.openId;
    if (id !== this.campaignId) {
      this.campaignId = id;
      this.list = id
        ? (this.store.stashes() as Stash[])
            .filter((stash) => stash && typeof stash.id === 'string')
            .map((stash) => ({
              ...stash,
              images: Array.isArray(stash.images)
                ? stash.images.map((img) => ({
                    ...img,
                    visible: typeof img.visible === 'boolean' ? img.visible : Boolean(stash.shown),
                    visibleTo:
                      img.visibleTo !== undefined
                        ? Array.isArray(img.visibleTo)
                          ? img.visibleTo
                          : null
                        : Array.isArray(stash.audience)
                          ? [...stash.audience]
                          : null,
                  }))
                : [],
            }))
        : [];
    }
    return this.list;
  }

  private removeImageFile(img: string): void {
    const assetsDir = this.store.assetsDir();
    if (!assetsDir || !img.startsWith(CAMPAIGN_ASSET_PREFIX)) return;
    try {
      rmSync(join(assetsDir, img.slice(CAMPAIGN_ASSET_PREFIX.length)), { force: true });
    } catch {
      // ignore missing file
    }
  }

  private save(): void {
    this.store.saveStashes(this.list);
    this.onChanged();
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => undefined).then(job);
    this.queue = run;
    return run;
  }

  private find(stashId: string): Stash {
    const stash = this.load().find((item) => item.id === stashId);
    if (!stash) throw new Error('Этой добычи или торговца уже нет');
    return stash;
  }

  // --- Что видно ---

  views(): StashView[] {
    return this.load().map((stash) => ({
      id: stash.id,
      kind: stash.kind,
      name: stash.name,
      shown: stash.shown,
      audience: Array.isArray(stash.audience) ? [...stash.audience] : 'all',
      fullPrice: stash.fullPrice,
      items: stash.items.map((item) => {
        const loose = this.engine.looseItem(item.source);
        return {
          id: item.id,
          name: loose?.name ?? String(item.source['name'] ?? ''),
          realName: loose?.realName ?? String(item.source['name'] ?? ''),
          img: loose?.img ?? null,
          type: loose?.type ?? String(item.source['type'] ?? ''),
          level: loose?.level ?? 0,
          rarity: loose?.rarity ?? 'common',
          quantity: item.quantity,
          identified: loose?.identified ?? true,
          customizable: loose?.customizable ?? false,
          bookPrice: `${coinText(coinsOfCopper(loose?.priceCp ?? 0))}${(loose?.per ?? 1) > 1 ? ` за ${loose?.per} шт.` : ''}`,
          price: item.price,
          per: loose?.per ?? 1,
          uuid: String((item.source['_stats'] as Json | undefined)?.['compendiumSource'] ?? '') || null,
        };
      }),
      piles: stash.piles.map((pile) => ({ id: pile.id, coins: { ...pile.coins }, text: coinText(pile.coins) })),
      images: (stash.images ?? []).map((img) => ({
        id: img.id,
        img: img.img,
        visible: Boolean(img.visible),
        visibleTo: Array.isArray(img.visibleTo) ? [...img.visibleTo] : null,
      })),
    }));
  }

  customizeInfo(stashId: string, itemId: string): ItemCustomizeInfo | null {
    const stash = this.load().find((entry) => entry.id === stashId);
    const item = stash?.items.find((entry) => entry.id === itemId);
    return item ? this.engine.looseItemCustomizeInfo(item.source) : null;
  }

  runeOptions(stashId: string, itemId: string, search?: string): BuildOption[] {
    const stash = this.load().find((entry) => entry.id === stashId);
    const item = stash?.items.find((entry) => entry.id === itemId);
    return item ? this.engine.looseItemRuneOptions(item.source, search) : [];
  }

  private visibleTo(stash: Stash, actorId: string): boolean {
    return stash.shown && (stash.audience === 'all' || (Array.isArray(stash.audience) && stash.audience.includes(actorId)));
  }

  /** Цена пачки у торговца, в медных. */
  private priceOf(item: StashItem): { copper: number; per: number } {
    const loose = this.engine.looseItem(item.source);
    return { copper: item.price ? copperOf(item.price) : (loose?.priceCp ?? 0), per: loose?.per ?? 1 };
  }

  /** Сколько торговец даст за вещь персонажа: полцены, сокровища и «всё по полной» — полная . */
  private sellPrice(stash: Stash, source: Json, quantity: number): number {
    const loose = this.engine.looseItem(source);
    if (!loose) return 0;
    const full = (loose.priceCp * quantity) / Math.max(1, loose.per);
    return Math.floor(stash.fullPrice || loose.treasure ? full : full / 2);
  }

  /** Что персонаж видит на телефоне. */
  phoneView(actorId: string): PhoneStash[] {
    const own = this.engine.actorSource(actorId);
    const sellable = (Array.isArray(own?.['items']) ? (own['items'] as Json[]) : []).filter((item) => {
      const type = String(item['type'] ?? '');
      const slug = String((item['system'] as Json | undefined)?.['slug'] ?? '');
      return ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'book'].includes(type) && !slug.endsWith('-pieces');
    });
    return this.load()
      .filter((stash) =>
        stash.kind === 'image'
          ? (stash.images ?? []).some((img) => Boolean(img.visible) && (!img.visibleTo || img.visibleTo.includes(actorId)))
          : this.visibleTo(stash, actorId),
      )
      .map((stash) => ({
        id: stash.id,
        kind: stash.kind,
        name: stash.name,
        items:
          stash.kind === 'image'
            ? []
            : stash.items
                .filter((item) => item.quantity === null || item.quantity > 0)
                .map((item) => {
                  const loose = this.engine.looseItem(item.source);
                  const price = stash.kind === 'merchant' ? this.priceOf(item) : null;
                  const identified = loose?.identified ?? true;
                  const uuid = identified ? String((item.source['_stats'] as Json | undefined)?.['compendiumSource'] ?? '') || null : null;
                  return {
                    id: item.id,
                    name: loose?.name ?? String(item.source['name'] ?? ''),
                    img: loose?.img ?? null,
                    type: loose?.type ?? '',
                    level: identified ? (loose?.level ?? 0) : null,
                    quantity: item.quantity,
                    identified,
                    uuid,
                    price: price ? `${coinText(coinsOfCopper(price.copper))}${price.per > 1 ? ` за ${price.per} шт.` : ''}` : null,
                    priceCp: price?.copper ?? 0,
                    per: price?.per ?? 1,
                  };
                }),
        piles: stash.kind === 'loot' ? stash.piles.map((pile) => ({ id: pile.id, text: coinText(pile.coins), copper: copperOf(pile.coins), coins: { ...pile.coins } })) : [],
        offers:
          stash.kind === 'merchant'
            ? sellable
                .filter((item) => {
                  const loose = this.engine.looseItem(item);
                  return !loose || loose.identified !== false;
                })
                .map((item) => {
                  const loose = this.engine.looseItem(item);
                  const quantity = Math.min(quantityOf(item), Math.max(1, loose?.per ?? 1));
                  const price = this.sellPrice(stash, item, quantity);
                  const baseName = loose?.name ?? String(item['name'] ?? '');
                  return { itemId: String(item['_id']), name: `${baseName}${quantity > 1 ? ` ×${quantity}` : ''}`, quantity, price: coinText(coinsOfCopper(price)), priceCp: price };
                })
                .filter((offer) => offer.priceCp > 0)
            : [],
        images:
          stash.kind === 'image'
            ? (stash.images ?? [])
                .filter((img) => Boolean(img.visible) && (!img.visibleTo || img.visibleTo.includes(actorId)))
                .map((img) => ({ id: img.id, img: img.img }))
            : [],
      }));
  }

  // --- Правки Ведущего ---

  addImageFiles(stashId: string, filePaths: string[]): Promise<ActionResult> {
    return this.serial(async () => {
      try {
        if (!this.store.openId) throw new Error('Сначала открой кампанию');
        const assetsDir = this.store.assetsDir();
        if (!assetsDir) throw new Error('Папка кампании не открыта');
        const stash = this.find(stashId);
        if (stash.kind !== 'image') throw new Error('Картинки добавляются только в запись типа «Картинка»');
        stash.images ??= [];
        mkdirSync(assetsDir, { recursive: true });
        for (const path of filePaths) {
          if (stash.images.length >= MAX_IMAGES) throw new Error(`Картинок не больше ${MAX_IMAGES}`);
          const rawExt = extname(path).toLowerCase();
          if (rawExt !== '.png' && rawExt !== '.jpg' && rawExt !== '.jpeg') {
            throw new Error('Поддерживаются только картинки PNG и JPEG');
          }
          const size = statSync(path).size;
          if (size <= 0 || size > MAX_IMAGE_BYTES) throw new Error('Файл картинки слишком большой (больше 20 МБ)');
          const id = randomUUID().slice(0, 12);
          const ext = rawExt === '.jpeg' ? 'jpg' : rawExt.slice(1);
          const fileName = `stash_${stash.id}_${id}.${ext}`;
          copyFileSync(path, join(assetsDir, fileName));
          stash.images.push({ id, img: `${CAMPAIGN_ASSET_PREFIX}${fileName}`, visible: false, visibleTo: null });
        }
        this.save();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  addImageBuffer(stashId: string, bytes: Uint8Array, mime: 'image/png' | 'image/jpeg'): Promise<ActionResult> {
    return this.serial(async () => {
      try {
        if (!this.store.openId) throw new Error('Сначала открой кампанию');
        const assetsDir = this.store.assetsDir();
        if (!assetsDir) throw new Error('Папка кампании не открыта');
        const stash = this.find(stashId);
        if (stash.kind !== 'image') throw new Error('Картинки добавляются только в запись типа «Картинка»');
        stash.images ??= [];
        if (stash.images.length >= MAX_IMAGES) throw new Error(`Картинок не больше ${MAX_IMAGES}`);
        if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('Картинка пустая или больше 20 МБ');
        mkdirSync(assetsDir, { recursive: true });
        const id = randomUUID().slice(0, 12);
        const ext = mime === 'image/jpeg' ? 'jpg' : 'png';
        const fileName = `stash_${stash.id}_${id}.${ext}`;
        writeFileSync(join(assetsDir, fileName), bytes);
        stash.images.push({ id, img: `${CAMPAIGN_ASSET_PREFIX}${fileName}`, visible: false, visibleTo: null });
        this.save();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  edit(edit: StashEdit): Promise<ActionResult> {
    return this.serial(async () => {
      try {
        if (!this.store.openId) throw new Error('Сначала открой кампанию');
        await this.apply(edit);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  private async apply(edit: StashEdit): Promise<void> {
    const list = this.load();
    switch (edit.op) {
      case 'create': {
        const defaultName = edit.kind === 'loot' ? 'Добыча' : edit.kind === 'merchant' ? 'Торговец' : 'Картинка';
        const name = edit.name.trim().slice(0, 60) || defaultName;
        list.push({ id: randomUUID(), kind: edit.kind, name, shown: false, audience: [], fullPrice: false, items: [], piles: [], images: [] });
        break;
      }
      case 'remove': {
        const target = list.find((stash) => stash.id === edit.stashId);
        for (const img of target?.images ?? []) this.removeImageFile(img.img);
        this.list = list.filter((stash) => stash.id !== edit.stashId);
        break;
      }
      case 'update': {
        const stash = this.find(edit.stashId);
        if (typeof edit.name === 'string') stash.name = edit.name.trim().slice(0, 60) || stash.name;
        if (typeof edit.shown === 'boolean') stash.shown = edit.shown;
        if (edit.audience === 'all' || Array.isArray(edit.audience)) stash.audience = edit.audience === 'all' ? 'all' : edit.audience.map(String).slice(0, 20);
        if (typeof edit.fullPrice === 'boolean') stash.fullPrice = edit.fullPrice;
        break;
      }
      case 'add-item': {
        const stash = this.find(edit.stashId);
        if (stash.kind === 'image') throw new Error('В запись «Картинка» предметы не добавляются');
        if (stash.items.length >= MAX_ITEMS) throw new Error('Вещей уже слишком много');
        let source: Json | null;
        if (stash.kind === 'loot' && this.engine.createLooseItemWithChoices) {
          const picked = await this.engine.createLooseItemWithChoices(edit.uuid, edit.spellUuid, { resolveChoices: true });
          if (picked.cancelled) return;
          source = picked.source;
        } else {
          source = this.engine.createLooseItem(edit.uuid, edit.spellUuid);
        }
        if (!source) throw new Error('В библиотеке нет такой вещи');
        const quantity = Math.max(1, Math.min(9999, Math.trunc(edit.quantity ?? quantityOf(source)) || 1));
        stash.items.push({ id: randomUUID(), source: withQuantity(source, quantity), quantity, price: null });
        break;
      }
      case 'customize-item': {
        const stash = this.find(edit.stashId);
        const item = stash.items.find((entry) => entry.id === edit.itemId);
        if (!item) throw new Error('Этой вещи уже нет');
        const updated = this.engine.customizeLooseItem(item.source, edit.input, edit.strict);
        item.source = withQuantity(updated.source, Math.max(1, item.quantity ?? quantityOf(item.source)));
        break;
      }
      case 'remove-image': {
        const stash = this.find(edit.stashId);
        stash.images ??= [];
        const target = stash.images.find((entry) => entry.id === edit.imageId);
        if (target) this.removeImageFile(target.img);
        stash.images = stash.images.filter((entry) => entry.id !== edit.imageId);
        if (stash.kind === 'image') stash.shown = stash.images.some((img) => Boolean(img.visible));
        break;
      }
      case 'image-visibility': {
        const stash = this.find(edit.stashId);
        if (stash.kind !== 'image') throw new Error('Видимость картинок настраивается только для «Картинка»');
        stash.images ??= [];
        const ids = new Set(edit.imageIds);
        const visibleTo = edit.visibleTo ? edit.visibleTo.map(String).slice(0, 20) : null;
        for (const img of stash.images) {
          if (!ids.has(img.id)) continue;
          img.visible = Boolean(edit.visible);
          img.visibleTo = visibleTo ? [...visibleTo] : null;
        }
        stash.shown = stash.images.some((img) => Boolean(img.visible));
        break;
      }
      case 'item': {
        const stash = this.find(edit.stashId);
        const item = stash.items.find((entry) => entry.id === edit.itemId);
        if (!item) throw new Error('Этой вещи уже нет');
        if (edit.quantity === null && stash.kind === 'merchant') item.quantity = null;
        else if (typeof edit.quantity === 'number') {
          item.quantity = Math.max(0, Math.min(9999, Math.trunc(edit.quantity)));
          item.source = withQuantity(item.source, Math.max(1, item.quantity));
        }
        if (edit.price !== undefined) item.price = edit.price ? cleanCoins(edit.price) : null;
        if (typeof edit.identified === 'boolean') {
          const system = { ...((item.source['system'] as Json | undefined) ?? {}) };
          system['identification'] = { ...((system['identification'] as Json | undefined) ?? {}), status: edit.identified ? 'identified' : 'unidentified' };
          item.source = { ...item.source, system };
        }
        break;
      }
      case 'remove-item': {
        const stash = this.find(edit.stashId);
        stash.items = stash.items.filter((item) => item.id !== edit.itemId);
        break;
      }
      case 'split-item': {
        const stash = this.find(edit.stashId);
        const item = stash.items.find((entry) => entry.id === edit.itemId);
        if (!item || item.quantity === null || item.quantity < 2) throw new Error('Делить нечего');
        const count = Math.max(1, Math.min(item.quantity - 1, Math.trunc(edit.count) || 1));
        item.quantity -= count;
        item.source = withQuantity(item.source, item.quantity);
        stash.items.splice(stash.items.indexOf(item) + 1, 0, { id: randomUUID(), source: withQuantity(item.source, count), quantity: count, price: item.price });
        break;
      }
      case 'pile': {
        const stash = this.find(edit.stashId);
        const coins = cleanCoins(edit.coins);
        const pile = edit.pileId ? stash.piles.find((entry) => entry.id === edit.pileId) : null;
        if (pile) pile.coins = coins;
        else if (copperOf(coins) > 0) stash.piles.push({ id: randomUUID(), coins });
        stash.piles = stash.piles.filter((entry) => copperOf(entry.coins) > 0);
        break;
      }
      case 'remove-pile': {
        const stash = this.find(edit.stashId);
        stash.piles = stash.piles.filter((pile) => pile.id !== edit.pileId);
        break;
      }
      case 'split-pile': {
        const stash = this.find(edit.stashId);
        const pile = stash.piles.find((entry) => entry.id === edit.pileId);
        if (!pile) throw new Error('Этих монет уже нет');
        const shares = splitCoins(pile.coins, edit.parts);
        stash.piles.splice(stash.piles.indexOf(pile), 1, ...shares.map((coins) => ({ id: randomUUID(), coins })));
        break;
      }
      case 'give': {
        const result = await this.take(edit.actorId, edit.stashId, edit.itemId ?? null, edit.pileId ?? null, 'Ведущий');
        if (!result.ok) throw new Error(result.error);
        return;
      }
    }
    this.save();
  }

  // --- Обмен (игрок на телефоне или Ведущий) ---

  /** Забрать вещь или кучку монет из добычи целиком или частично (или «Отдать…» Ведущим). */
  private async take(
    actorId: string,
    stashId: string,
    itemId: string | null,
    pileId: string | null,
    by: string,
    part?: { quantity?: number | null; coins?: Partial<CoinFields> | null },
  ): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    const stash = this.find(stashId);
    if (stash.kind !== 'loot') return { ok: false, error: 'Это торговец: у него покупают' };
    const who = this.engine.actorName(actorId);
    if (pileId) {
      const pile = stash.piles.find((entry) => entry.id === pileId);
      if (!pile) return { ok: false, error: 'Эти монеты уже забрали' };
      let takeCoins: CoinFields;
      if (part?.coins) {
        takeCoins = {
          pp: Math.max(0, Math.min(pile.coins.pp, Math.trunc(Number(part.coins.pp ?? 0)) || 0)),
          gp: Math.max(0, Math.min(pile.coins.gp, Math.trunc(Number(part.coins.gp ?? 0)) || 0)),
          sp: Math.max(0, Math.min(pile.coins.sp, Math.trunc(Number(part.coins.sp ?? 0)) || 0)),
          cp: Math.max(0, Math.min(pile.coins.cp, Math.trunc(Number(part.coins.cp ?? 0)) || 0)),
        };
        if (copperOf(takeCoins) <= 0) return { ok: false, error: 'Выбери хотя бы одну монету' };
      } else {
        takeCoins = { ...pile.coins };
      }
      const remaining: CoinFields = {
        pp: pile.coins.pp - takeCoins.pp,
        gp: pile.coins.gp - takeCoins.gp,
        sp: pile.coins.sp - takeCoins.sp,
        cp: pile.coins.cp - takeCoins.cp,
      };
      const isFull = copperOf(remaining) === 0;
      const undo: StashUndo = isFull
        ? { stashId, returnPile: { id: pile.id, coins: { ...takeCoins } } }
        : { stashId, restockPile: { pileId: pile.id, coins: { ...takeCoins } } };
      const result = await this.engine.exchange(actorId, { addCoins: takeCoins }, `${who} забрал: ${coinText(takeCoins)} (${stash.name})`, undo);
      if (!result.ok) return { ok: false, error: result.error ?? 'Не получилось' };
      if (isFull) stash.piles = stash.piles.filter((entry) => entry !== pile);
      else pile.coins = remaining;
      this.save();
      this.log.add('info', `${by}: ${who} забрал ${coinText(takeCoins)} из «${stash.name}»`);
      return { ok: true, message: `Забрано: ${coinText(takeCoins)}` };
    }
    const item = stash.items.find((entry) => entry.id === itemId);
    if (!item || item.quantity === 0) return { ok: false, error: 'Эту вещь уже забрали' };
    const available = item.quantity ?? quantityOf(item.source);
    const requested = typeof part?.quantity === 'number' && Number.isFinite(part.quantity) ? Math.max(1, Math.min(available, Math.trunc(part.quantity))) : available;
    const isFull = requested >= available;
    const name = this.engine.looseItem(item.source)?.name ?? String(item.source['name'] ?? '');
    const label = `${name}${requested > 1 ? ` ×${requested}` : ''}`;
    const takenSnapshot: StashItem = { id: item.id, source: withQuantity(item.source, requested), quantity: requested, price: item.price };
    const undo: StashUndo = isFull
      ? { stashId, returnItem: takenSnapshot }
      : { stashId, restock: { itemId: item.id, quantity: requested, fallbackItem: takenSnapshot } };
    const result = await this.engine.exchange(actorId, { add: [withQuantity(item.source, requested)] }, `${who} забрал: ${label} (${stash.name})`, undo);
    if (!result.ok) return { ok: false, error: result.error ?? 'Не получилось' };
    if (isFull) {
      stash.items = stash.items.filter((entry) => entry !== item);
    } else {
      item.quantity = available - requested;
      item.source = withQuantity(item.source, item.quantity);
    }
    this.save();
    this.log.add('info', `${by}: ${who} забрал «${label}» из «${stash.name}»`);
    return { ok: true, message: `Забрано: ${label}` };
  }

  private async buy(actorId: string, stashId: string, itemId: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    const stash = this.find(stashId);
    if (stash.kind !== 'merchant') return { ok: false, error: 'Это добыча: её забирают' };
    const item = stash.items.find((entry) => entry.id === itemId);
    if (!item || item.quantity === 0) return { ok: false, error: 'Этого у торговца больше нет' };
    const { copper, per } = this.priceOf(item);
    const quantity = item.quantity === null ? per : Math.min(per, item.quantity);
    const cost = Math.ceil((copper * quantity) / per);
    const wallet = this.engine.walletCopper(actorId);
    if (cost > wallet) return { ok: false, error: `Не хватает ${coinText(coinsOfCopper(cost - wallet))}` };
    const who = this.engine.actorName(actorId);
    const name = this.engine.looseItem(item.source)?.name ?? String(item.source['name'] ?? '');
    const label = `${name}${quantity > 1 ? ` ×${quantity}` : ''}`;
    const result = await this.engine.exchange(actorId, { add: [withQuantity(item.source, quantity)], pay: coinsOfCopper(cost) }, `${who} купил: ${label}, ${coinText(coinsOfCopper(cost))} (${stash.name})`, {
      stashId,
      ...(item.quantity === null ? {} : { restock: { itemId: item.id, quantity } }),
    } satisfies StashUndo);
    if (!result.ok) return { ok: false, error: result.error ?? 'Не получилось' };
    if (item.quantity !== null) {
      item.quantity -= quantity;
      item.source = withQuantity(item.source, Math.max(1, item.quantity));
    }
    this.save();
    return { ok: true, message: `Куплено: ${label} за ${coinText(coinsOfCopper(cost))}` };
  }

  private async sell(actorId: string, stashId: string, ownItemId: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    const stash = this.find(stashId);
    if (stash.kind !== 'merchant') return { ok: false, error: 'Продают торговцу' };
    const own = (this.engine.actorSource(actorId)?.['items'] as Json[] | undefined)?.find((item) => item['_id'] === ownItemId);
    if (!own) return { ok: false, error: 'Этой вещи у персонажа уже нет' };
    const loose = this.engine.looseItem(own);
    const quantity = Math.min(quantityOf(own), Math.max(1, loose?.per ?? 1));
    const price = this.sellPrice(stash, own, quantity);
    if (price <= 0) return { ok: false, error: 'Эта вещь ничего не стоит' };
    const who = this.engine.actorName(actorId);
    const displayName = loose?.name ?? String(own['name'] ?? '');
    const label = `${displayName}${quantity > 1 ? ` ×${quantity}` : ''}`;
    const stockId = randomUUID();
    const result = await this.engine.exchange(actorId, { remove: { itemId: ownItemId, quantity }, addCoins: coinsOfCopper(price) }, `${who} продал: ${label}, ${coinText(coinsOfCopper(price))} (${stash.name})`, { stashId, unsell: { itemId: stockId, quantity } } satisfies StashUndo);
    if (!result.ok) return { ok: false, error: result.error ?? 'Не получилось' };
    // Проданное торговец выставляет у себя — по цене книги.
    if (result.removed) stash.items.push({ id: stockId, source: result.removed, quantity, price: null });
    this.save();
    return { ok: true, message: `Продано: ${label} за ${coinText(coinsOfCopper(price))}` };
  }

  /** Просьба с телефона: по очереди, первым нажавший получает вещь. */
  phoneRequest(
    actorId: string,
    action: 'take' | 'buy' | 'sell',
    stashId: string,
    itemId: string | null,
    pileId: string | null,
    deviceName: string,
    part?: { quantity?: number | null; coins?: Partial<CoinFields> | null },
  ): Promise<{ ok: boolean; error?: string; message?: string }> {
    return this.serial(async () => {
      try {
        const stash = this.find(stashId);
        if (!this.visibleTo(stash, actorId)) return { ok: false, error: 'Ведущий это уже не показывает' };
        if (action === 'take') return await this.take(actorId, stashId, itemId, pileId, `📱 ${deviceName}`, part);
        if (action === 'buy') return itemId ? await this.buy(actorId, stashId, itemId) : { ok: false, error: 'Что купить?' };
        return itemId ? await this.sell(actorId, stashId, itemId) : { ok: false, error: 'Что продать?' };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  /** Отмена обмена из журнала: вещь и монеты — обратно. */
  private undo(data: StashUndo): void {
    const stash = this.load().find((item) => item.id === data?.stashId);
    if (!stash) return;
    if (data.returnItem) {
      const existing = stash.items.find((entry) => entry.id === data.returnItem!.id);
      if (existing && existing.quantity !== null) {
        existing.quantity += data.returnItem.quantity ?? quantityOf(data.returnItem.source);
        existing.source = withQuantity(existing.source, Math.max(1, existing.quantity));
      } else if (!existing) {
        stash.items.push(structuredClone(data.returnItem));
      }
    }
    if (data.returnPile) {
      const existing = stash.piles.find((entry) => entry.id === data.returnPile!.id);
      if (existing) {
        existing.coins = {
          pp: existing.coins.pp + data.returnPile.coins.pp,
          gp: existing.coins.gp + data.returnPile.coins.gp,
          sp: existing.coins.sp + data.returnPile.coins.sp,
          cp: existing.coins.cp + data.returnPile.coins.cp,
        };
      } else {
        stash.piles.push(structuredClone(data.returnPile));
      }
    }
    if (data.restock) {
      const item = stash.items.find((entry) => entry.id === data.restock!.itemId);
      if (item && item.quantity !== null) {
        item.quantity += data.restock.quantity;
        item.source = withQuantity(item.source, Math.max(1, item.quantity));
      } else if (!item && data.restock.fallbackItem) {
        stash.items.push(structuredClone(data.restock.fallbackItem));
      }
    }
    if (data.restockPile) {
      const pile = stash.piles.find((entry) => entry.id === data.restockPile!.pileId);
      if (pile) {
        pile.coins = {
          pp: pile.coins.pp + data.restockPile.coins.pp,
          gp: pile.coins.gp + data.restockPile.coins.gp,
          sp: pile.coins.sp + data.restockPile.coins.sp,
          cp: pile.coins.cp + data.restockPile.coins.cp,
        };
      } else {
        stash.piles.push({ id: data.restockPile.pileId, coins: { ...data.restockPile.coins } });
      }
    }
    if (data.unsell) {
      const item = stash.items.find((entry) => entry.id === data.unsell!.itemId);
      if (item && item.quantity !== null) {
        if (item.quantity > data.unsell.quantity) {
          item.quantity -= data.unsell.quantity;
          item.source = withQuantity(item.source, item.quantity);
        } else {
          stash.items = stash.items.filter((entry) => entry.id !== data.unsell!.itemId);
        }
      }
    }
    this.save();
  }
}
