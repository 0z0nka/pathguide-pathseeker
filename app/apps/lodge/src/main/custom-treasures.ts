import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CatalogEntry, CatalogQuery, LibraryQuery, LibraryRow } from '@lodge/data';
import type { CoinFields } from '../shared/types';
import { coinText, coinsOfCopper, copperOf } from './stashes';

type Json = Record<string, unknown>;

export const CUSTOM_PACK = 'lodge.custom';
const TREASURE_IMG = 'systems/pf2e/icons/default-icons/treasure.svg';
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export interface CustomTreasureRecord {
  id: string;
  name: string;
  price: CoinFields;
  bulk: string;
  description: string;
  updatedAt: number;
}

export interface CustomTreasureInput {
  id?: string | null;
  name: string;
  price: Partial<CoinFields>;
  bulk: string;
  description: string;
}

export const customTreasureUuid = (id: string): string => `Compendium.${CUSTOM_PACK}.Item.${id}`;

export function parseCustomTreasureId(reference: string): string | null {
  const clean = reference.trim().split('#')[0] ?? '';
  if (!clean.startsWith(`Compendium.${CUSTOM_PACK}.`)) return null;
  const parts = clean.slice(`Compendium.${CUSTOM_PACK}.`.length).split('.');
  if (parts[0] === 'Item' && parts.length > 1) return parts.slice(1).join('.') || null;
  return parts.join('.') || null;
}

function generateId(): string {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) out += ID_CHARS[bytes[i]! % ID_CHARS.length];
  return out;
}

const cleanCoins = (raw: Partial<CoinFields> | null | undefined): CoinFields => ({
  pp: Math.max(0, Math.min(999_999, Math.trunc(Number(raw?.pp ?? 0)) || 0)),
  gp: Math.max(0, Math.min(999_999, Math.trunc(Number(raw?.gp ?? 0)) || 0)),
  sp: Math.max(0, Math.min(999_999, Math.trunc(Number(raw?.sp ?? 0)) || 0)),
  cp: Math.max(0, Math.min(999_999, Math.trunc(Number(raw?.cp ?? 0)) || 0)),
});

export function normalizeBulkInput(raw: string | number | null | undefined): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return '0';
    if (raw > 0 && raw < 1) return 'L';
    return String(Math.min(100, Math.trunc(raw)));
  }
  const s = String(raw ?? '').trim();
  if (!s || s === '—' || s === '-' || s === '0') return '0';
  if (/^[lл]$/i.test(s) || s === '0.1' || s === '0,1') return 'L';
  const n = Math.trunc(Number(s.replace(',', '.')));
  return Number.isFinite(n) && n > 0 ? String(Math.min(100, n)) : '0';
}

export function parseBulkValue(bulk: string): number {
  const clean = normalizeBulkInput(bulk);
  if (clean === 'L') return 0.1;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function descriptionToHtml(text: string): string {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  return clean
    .split(/\n{2,}/)
    .map((block) => `<p>${block.split('\n').map(escapeHtml).join('<br>')}</p>`)
    .join('');
}

const TRANS: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .split('')
    .map((ch) => TRANS[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'custom-treasure';
}

function priceObject(coins: CoinFields): Record<string, number> {
  const out: Record<string, number> = {};
  if (coins.pp > 0) out['pp'] = coins.pp;
  if (coins.gp > 0) out['gp'] = coins.gp;
  if (coins.sp > 0) out['sp'] = coins.sp;
  if (coins.cp > 0) out['cp'] = coins.cp;
  if (!Object.keys(out).length) out['gp'] = 0;
  return out;
}

export function toPf2eItem(record: CustomTreasureRecord): Json {
  const uuid = customTreasureUuid(record.id);
  return {
    _id: record.id,
    name: record.name,
    type: 'treasure',
    img: TREASURE_IMG,
    effects: [],
    flags: { lodge: { customTreasure: true } },
    _stats: { compendiumSource: uuid },
    system: {
      baseItem: null,
      bulk: { value: parseBulkValue(record.bulk) },
      category: 'art-object',
      containerId: null,
      description: { value: descriptionToHtml(record.description) },
      equipped: { carryType: 'worn' },
      hardness: 0,
      hp: { max: 0, value: 0 },
      level: { value: 0 },
      material: { grade: null, type: null },
      price: { value: priceObject(record.price) },
      publication: { license: 'ORC', remaster: true, title: 'Своё' },
      quantity: 1,
      rules: [],
      size: 'med',
      slug: slugifyName(record.name),
      traits: { rarity: 'common', value: [] },
    },
  };
}

export function customTreasurePriceLabel(price: CoinFields): string {
  const cp = copperOf(price);
  if (cp <= 0) return '0 зм';
  const hasPl = price.pp > 0 && price.gp === 0 && price.sp === 0 && price.cp === 0;
  return hasPl ? coinText(price) : coinText(coinsOfCopper(copperOf(price)));
}

const normText = (value: string): string => value.toLowerCase().replace(/ё/g, 'е').trim();

export class CustomTreasureStore {
  private records: CustomTreasureRecord[] = [];
  private loaded = false;

  constructor(private readonly filePath: string) {}

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!existsSync(this.filePath)) {
      this.records = [];
      return;
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown;
      if (!Array.isArray(raw)) {
        this.records = [];
        return;
      }
      this.records = raw
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
        .map((entry) => ({
          id: typeof entry['id'] === 'string' && /^[A-Za-z0-9]{4,32}$/.test(entry['id']) ? entry['id'] : generateId(),
          name: String(entry['name'] ?? '').trim().slice(0, 120) || 'Сокровище',
          price: cleanCoins((entry['price'] as Partial<CoinFields> | undefined) ?? {}),
          bulk: normalizeBulkInput(String(entry['bulk'] ?? '0')),
          description: String(entry['description'] ?? '').slice(0, 4000),
          updatedAt: Number(entry['updatedAt']) || Date.now(),
        }));
    } catch {
      this.records = [];
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.records, null, 2), 'utf8');
    renameSync(tmp, this.filePath);
  }

  list(): CustomTreasureRecord[] {
    this.ensureLoaded();
    return [...this.records]
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      .map((r) => ({ ...r, price: { ...r.price } }));
  }

  get(id: string): CustomTreasureRecord | null {
    this.ensureLoaded();
    const found = this.records.find((r) => r.id === id);
    return found ? { ...found, price: { ...found.price } } : null;
  }

  save(input: CustomTreasureInput): CustomTreasureRecord {
    this.ensureLoaded();
    const name = String(input.name ?? '').trim().slice(0, 120);
    if (!name) throw new Error('Укажи название сокровища');
    const clean: CustomTreasureRecord = {
      id: input.id && this.records.some((r) => r.id === input.id) ? input.id : input.id && /^[A-Za-z0-9]{4,32}$/.test(input.id) ? input.id : generateId(),
      name,
      price: cleanCoins(input.price),
      bulk: normalizeBulkInput(input.bulk),
      description: String(input.description ?? '').trim().slice(0, 4000),
      updatedAt: Date.now(),
    };
    const idx = this.records.findIndex((r) => r.id === clean.id);
    if (idx >= 0) this.records[idx] = clean;
    else this.records.push(clean);
    this.persist();
    return { ...clean, price: { ...clean.price } };
  }

  remove(id: string): boolean {
    this.ensureLoaded();
    const before = this.records.length;
    this.records = this.records.filter((r) => r.id !== id);
    if (this.records.length === before) return false;
    this.persist();
    return true;
  }

  toLibraryRow(record: CustomTreasureRecord, index: number): LibraryRow {
    return {
      id: -(index + 1),
      uuid: customTreasureUuid(record.id),
      name: record.name,
      nameEn: record.name,
      kind: 'equipment',
      type: 'treasure',
      level: 0,
      rarity: 'common',
      category: 'treasure',
      remaster: true,
      legacy: false,
      translated: 2,
      img: TREASURE_IMG,
    };
  }

  filterForLibrary(query: Pick<LibraryQuery, 'tab' | 'text' | 'levelMin' | 'levelMax' | 'rarities' | 'categories' | 'subtypes' | 'kinds' | 'sourceId' | 'traits' | 'traditions' | 'sizes' | 'priceMinCp' | 'priceMaxCp'>): LibraryRow[] {
    const items = this.list();
    if (!items.length) return [];
    const wantWords = normText(query.text ?? '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    const tab = query.tab;
    if (tab !== 'custom' && tab !== 'equipment' && tab !== 'all') return [];
    if (tab === 'equipment' && query.kinds?.length && !query.kinds.includes('equipment')) return [];
    if (tab !== 'custom') {
      if (typeof query.levelMin === 'number' && 0 < query.levelMin) return [];
      if (typeof query.levelMax === 'number' && 0 > query.levelMax) return [];
      if (query.rarities?.length && !query.rarities.includes('common')) return [];
      if (query.categories?.length && !query.categories.includes('treasure')) return [];
      if (query.subtypes?.length) return [];
      if (typeof query.sourceId === 'number') return [];
      if (query.traits?.length) return [];
      if (query.traditions?.length) return [];
      if (query.sizes?.length) return [];
    }
    const minCp = typeof query.priceMinCp === 'number' ? query.priceMinCp : null;
    const maxCp = typeof query.priceMaxCp === 'number' ? query.priceMaxCp : null;
    const matched = items.filter((record) => {
      if (wantWords.length) {
        const hay = normText(`${record.name} ${record.description}`);
        if (!wantWords.every((w) => hay.includes(w))) return false;
      }
      if (minCp !== null || maxCp !== null) {
        const cp = copperOf(record.price);
        if (minCp !== null && cp < minCp) return false;
        if (maxCp !== null && cp > maxCp) return false;
      }
      return true;
    });
    return matched.map((r, i) => this.toLibraryRow(r, i));
  }

  compendiumIndex(): { _id: string; name: string; originalName: string; type: string; img: string | null; level: number; slug: string }[] {
    return this.list().map((record) => ({
      _id: record.id,
      name: record.name,
      originalName: record.name,
      type: 'treasure',
      img: TREASURE_IMG,
      level: 0,
      slug: slugifyName(record.name),
    }));
  }

  compendiumDocument(id: string): Json | null {
    const found = this.get(id);
    return found ? toPf2eItem(found) : null;
  }

  compendiumDocuments(): Json[] {
    return this.list().map(toPf2eItem);
  }

  catalogEntries(query: CatalogQuery): CatalogEntry[] {
    if (query.kind !== 'equipment') return [];
    const items = this.list();
    if (!items.length) return [];
    const text = normText(query.text ?? '');
    const matchWords = normText(query.search ?? '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    const out: CatalogEntry[] = [];
    for (const record of items) {
      const uuid = customTreasureUuid(record.id);
      const slug = slugifyName(record.name);
      if (query.uuids && !query.uuids.includes(uuid)) continue;
      if (query.slugs && !query.slugs.includes(slug)) continue;
      if (query.namesEn && !query.namesEn.some((n) => normText(n) === normText(record.name))) continue;
      if (typeof query.maxLevel === 'number' && 0 > query.maxLevel) continue;
      if (text && !normText(record.name).includes(text)) continue;
      if (matchWords.length) {
        const hay = normText(`${record.name} ${record.description}`);
        if (!matchWords.every((w) => hay.includes(w))) continue;
      }
      out.push({
        uuid,
        pack: CUSTOM_PACK,
        slug,
        type: 'treasure',
        name: record.name,
        nameEn: record.name,
        level: 0,
        rarity: 'common',
        img: TREASURE_IMG,
        remaster: true,
        source: 'Своё',
        category: 'art-object',
        traits: [],
        traitLabels: [],
        prerequisites: [],
        maxTakable: 1,
        summary: {
          price: priceObject(record.price),
          per: 1,
          quantity: 1,
          bulk: parseBulkValue(record.bulk),
          itemType: 'treasure',
          subtype: 'art-object',
          group: null,
          baseItem: null,
          usage: null,
          range: null,
          damage: null,
          facets: ['gear', 'gear:misc'],
          spellSlot: null,
        },
      });
    }
    return typeof query.limit === 'number' ? out.slice(0, Math.max(1, Math.trunc(query.limit))) : out;
  }
}
