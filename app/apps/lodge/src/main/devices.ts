import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Запомненные телефоны. Телефон один раз сканирует QR-код с кодом сессии,
 * получает постоянный ключ и дальше подключается сам — без кода. Ведущий видит список и может отключить
 * любой телефон: ключ стирается, и этому телефону придётся сканировать QR-код заново.
 *
 * Телефон запоминается Ложей, а не кампанией: к какому персонажу он привязан — отдельно в каждой кампании.
 * Файл devices.json лежит рядом с папками кампаний.
 */
export interface DeviceRecord {
  id: string;
  key: string;
  /** Название телефона: «Redmi Note 8 Pro». */
  name: string;
  pairedAt: number;
  lastSeenAt: number;
  lastAddress: string;
  appVersion: string;
  /** Кампания → персонаж, которого показывает телефон. */
  bindings: Record<string, string>;
}

interface DevicesFile {
  /** Ложа этого ноутбука: телефон по нему отличает «свою» Ложу. */
  lodgeId: string;
  devices: DeviceRecord[];
}

const hex = (bytes: number): string => randomBytes(bytes).toString('hex');

export class DeviceRegistry {
  private data: DevicesFile = { lodgeId: hex(4), devices: [] };
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly file: string) {
    try {
      if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<DevicesFile>;
        if (typeof parsed.lodgeId === 'string') this.data.lodgeId = parsed.lodgeId;
        if (Array.isArray(parsed.devices)) this.data.devices = parsed.devices.filter(isRecord);
      }
    } catch {
      // Файл испорчен — начинаем с пустого списка: телефоны просто отсканируют QR-код заново.
    }
  }

  get lodgeId(): string {
    return this.data.lodgeId;
  }

  list(): DeviceRecord[] {
    return [...this.data.devices];
  }

  get(id: string): DeviceRecord | null {
    return this.data.devices.find((device) => device.id === id) ?? null;
  }

  /** Телефон с этим ключом; null — такого нет (отключён Ведущим или это ключ другой Ложи). */
  verify(id: unknown, key: unknown): DeviceRecord | null {
    if (typeof id !== 'string' || typeof key !== 'string') return null;
    const device = this.get(id);
    if (!device) return null;
    const a = Buffer.from(device.key);
    const b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b) ? device : null;
  }

  /** Новый телефон: выдаёт ему постоянный ключ. */
  pair(name: string, address: string, appVersion: string): DeviceRecord {
    const now = Date.now();
    const device: DeviceRecord = { id: hex(4), key: hex(16), name, pairedAt: now, lastSeenAt: now, lastAddress: address, appVersion, bindings: {} };
    this.data.devices.push(device);
    this.save(true);
    return device;
  }

  touch(id: string, patch: Partial<Pick<DeviceRecord, 'name' | 'lastAddress' | 'appVersion' | 'lastSeenAt'>>): void {
    const device = this.get(id);
    if (!device) return;
    Object.assign(device, patch);
    this.save();
  }

  /** Привязать телефон к персонажу кампании (actorId null — отвязать). */
  bind(id: string, campaignId: string, actorId: string | null): DeviceRecord | null {
    const device = this.get(id);
    if (!device) return null;
    if (actorId) device.bindings[campaignId] = actorId;
    else delete device.bindings[campaignId];
    this.save(true);
    return device;
  }

  /** Убрать персонажа из привязок всех телефонов (персонажа удалили из кампании). */
  unbindActor(campaignId: string, actorId: string): void {
    let changed = false;
    for (const device of this.data.devices) {
      if (device.bindings[campaignId] === actorId) {
        delete device.bindings[campaignId];
        changed = true;
      }
    }
    if (changed) this.save(true);
  }

  remove(id: string): boolean {
    const before = this.data.devices.length;
    this.data.devices = this.data.devices.filter((device) => device.id !== id);
    if (this.data.devices.length === before) return false;
    this.save(true);
    return true;
  }

  /** Сохраняет файл: сразу (сопряжение, привязка) или чуть погодя (время «был на связи»). */
  private save(now = false): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!now) {
      this.saveTimer = setTimeout(() => this.write(), 2000);
      return;
    }
    this.write();
  }

  flush(): void {
    if (this.saveTimer) this.write();
  }

  private write(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      // Сначала во временный файл: выключение посреди записи не испортит список.
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(this.data, null, 1), 'utf8');
      renameSync(temp, this.file);
    } catch {
      // Не записалось — список останется в памяти до следующей попытки.
    }
  }
}

function isRecord(value: unknown): value is DeviceRecord {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<DeviceRecord>;
  if (typeof item.id !== 'string' || typeof item.key !== 'string' || typeof item.name !== 'string') return false;
  item.bindings = typeof item.bindings === 'object' && item.bindings !== null ? item.bindings : {};
  item.pairedAt = Number(item.pairedAt) || 0;
  item.lastSeenAt = Number(item.lastSeenAt) || 0;
  item.lastAddress = typeof item.lastAddress === 'string' ? item.lastAddress : '';
  item.appVersion = typeof item.appVersion === 'string' ? item.appVersion : '';
  return true;
}
