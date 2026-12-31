/**
 * Чтение компендиумов модулей Foundry. Они хранятся не файлами JSON, а базой LevelDB:
 * папка с файлами *.ldb (отсортированные таблицы) и *.log (журнал последних записей).
 *
 * Здесь — маленькая читалка формата без сторонних библиотек: только то, что нужно, чтобы
 * достать все пары «ключ — значение». Писать в базу она не умеет и не должна.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Json = Record<string, unknown>;

interface Entry {
  sequence: number;
  /** null — запись удалена. */
  value: Uint8Array | null;
}

/** Все живые записи базы: ключ → значение (текстом). */
export function readLevelDb(dir: string): Map<string, string> {
  const latest = new Map<string, Entry>();
  const put = (key: string, entry: Entry): void => {
    const known = latest.get(key);
    if (!known || entry.sequence >= known.sequence) latest.set(key, entry);
  };

  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (/\.(ldb|sst)$/.test(name)) readTable(readFileSync(file), put);
    else if (name.endsWith('.log')) readLog(readFileSync(file), put);
  }

  const result = new Map<string, string>();
  const decoder = new TextDecoder();
  for (const [key, entry] of latest) {
    if (entry.value) result.set(key, decoder.decode(entry.value));
  }
  return result;
}

// --- Таблица (*.ldb) ------------------------------------------------------------------------------

const TABLE_MAGIC = [0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb];

function readTable(file: Uint8Array, put: (key: string, entry: Entry) => void): void {
  if (file.length < 48) return;
  const footer = file.subarray(file.length - 48);
  if (!TABLE_MAGIC.every((byte, index) => footer[40 + index] === byte)) throw new Error('Файл не похож на таблицу LevelDB');
  const reader = new Reader(footer);
  reader.varint(); // указатель на служебный блок: смещение
  reader.varint(); // и размер
  const indexOffset = reader.varint();
  const indexSize = reader.varint();

  const decoder = new TextDecoder();
  for (const { value: handle } of blockEntries(readBlock(file, indexOffset, indexSize))) {
    const pointer = new Reader(handle);
    const offset = pointer.varint();
    const size = pointer.varint();
    for (const { key, value } of blockEntries(readBlock(file, offset, size))) {
      // Внутренний ключ = ключ пользователя + 8 байт: номер записи и её вид (1 — значение, 0 — удаление).
      if (key.length < 8) continue;
      const trailer = key.subarray(key.length - 8);
      const kind = trailer[0];
      const sequence = trailer[1]! + trailer[2]! * 2 ** 8 + trailer[3]! * 2 ** 16 + trailer[4]! * 2 ** 24 + trailer[5]! * 2 ** 32 + trailer[6]! * 2 ** 40;
      put(decoder.decode(key.subarray(0, key.length - 8)), { sequence, value: kind === 1 ? value : null });
    }
  }
}

/** Блок таблицы: за данными идёт байт «сжато ли» и 4 байта контрольной суммы. */
function readBlock(file: Uint8Array, offset: number, size: number): Uint8Array {
  const raw = file.subarray(offset, offset + size);
  const compression = file[offset + size];
  if (compression === 0) return raw;
  if (compression === 1) return snappyDecompress(raw);
  throw new Error(`Неизвестное сжатие блока LevelDB: ${compression}`);
}

/** Записи блока: ключи хранятся «разницей» с предыдущим ключом. */
function* blockEntries(block: Uint8Array): Generator<{ key: Uint8Array; value: Uint8Array }> {
  if (block.length < 4) return;
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const restarts = view.getUint32(block.length - 4, true);
  const end = block.length - 4 - restarts * 4;
  const reader = new Reader(block);
  let previous: Uint8Array = new Uint8Array(0);
  while (reader.position < end) {
    const shared = reader.varint();
    const unshared = reader.varint();
    const valueLength = reader.varint();
    const key = new Uint8Array(shared + unshared);
    key.set(previous.subarray(0, shared));
    key.set(reader.bytes(unshared), shared);
    const value = reader.bytes(valueLength);
    previous = key;
    yield { key, value };
  }
}

// --- Журнал (*.log) -------------------------------------------------------------------------------

const LOG_BLOCK = 32768;

function readLog(file: Uint8Array, put: (key: string, entry: Entry) => void): void {
  const decoder = new TextDecoder();
  let pending: Uint8Array[] = [];
  for (let blockStart = 0; blockStart < file.length; blockStart += LOG_BLOCK) {
    const blockEnd = Math.min(blockStart + LOG_BLOCK, file.length);
    let position = blockStart;
    // Заголовок куска: 4 байта суммы, 2 байта длины, 1 байт вида (1 — целиком, 2 — начало, 3 — середина, 4 — конец).
    while (position + 7 <= blockEnd) {
      const length = file[position + 4]! + file[position + 5]! * 256;
      const kind = file[position + 6]!;
      if (kind === 0 && length === 0) break; // добивка нулями до конца блока
      const data = file.subarray(position + 7, position + 7 + length);
      position += 7 + length;
      if (kind === 1) pending = [data];
      else if (kind === 2) pending = [data];
      else pending.push(data);
      if (kind === 1 || kind === 4) {
        readBatch(concat(pending), decoder, put);
        pending = [];
      }
    }
  }
}

/** Пачка записей из журнала: номер первой записи, их число, затем сами записи. */
function readBatch(batch: Uint8Array, decoder: TextDecoder, put: (key: string, entry: Entry) => void): void {
  if (batch.length < 12) return;
  const sequence = batch[0]! + batch[1]! * 2 ** 8 + batch[2]! * 2 ** 16 + batch[3]! * 2 ** 24 + batch[4]! * 2 ** 32 + batch[5]! * 2 ** 40;
  const count = new DataView(batch.buffer, batch.byteOffset, batch.byteLength).getUint32(8, true);
  const reader = new Reader(batch);
  reader.position = 12;
  for (let index = 0; index < count && reader.position < batch.length; index++) {
    const kind = reader.byte();
    const key = decoder.decode(reader.bytes(reader.varint()));
    const value = kind === 1 ? reader.bytes(reader.varint()) : null;
    put(key, { sequence: sequence + index, value });
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

// --- Сжатие Snappy --------------------------------------------------------------------------------

/** Распаковка Snappy: поток из «буквальных» кусков и ссылок «повтори N байт, отступив назад на M». */
export function snappyDecompress(input: Uint8Array): Uint8Array {
  const reader = new Reader(input);
  const output = new Uint8Array(reader.varint());
  let written = 0;
  while (reader.position < input.length) {
    const tag = reader.byte();
    const kind = tag & 3;
    if (kind === 0) {
      let length = tag >> 2;
      if (length >= 60) {
        const extra = length - 59;
        length = 0;
        for (let index = 0; index < extra; index++) length += reader.byte() * 2 ** (8 * index);
      }
      length += 1;
      output.set(reader.bytes(length), written);
      written += length;
      continue;
    }
    let length: number;
    let offset: number;
    if (kind === 1) {
      length = ((tag >> 2) & 7) + 4;
      offset = ((tag >> 5) << 8) | reader.byte();
    } else if (kind === 2) {
      length = (tag >> 2) + 1;
      offset = reader.byte() | (reader.byte() << 8);
    } else {
      length = (tag >> 2) + 1;
      offset = reader.byte() + reader.byte() * 2 ** 8 + reader.byte() * 2 ** 16 + reader.byte() * 2 ** 24;
    }
    if (offset === 0 || offset > written) throw new Error('Повреждённые данные Snappy');
    // Копируем по одному байту: кусок может ссылаться на самого себя (повтор узора).
    for (let index = 0; index < length; index++) output[written + index] = output[written - offset + index]!;
    written += length;
  }
  return output;
}

class Reader {
  position = 0;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
  }

  byte(): number {
    return this.data[this.position++] ?? 0;
  }

  bytes(length: number): Uint8Array {
    const slice = this.data.subarray(this.position, this.position + length);
    this.position += length;
    return slice;
  }

  /** Число переменной длины: по 7 бит в байте, старший бит — «есть продолжение». */
  varint(): number {
    let result = 0;
    let shift = 1;
    for (;;) {
      const byte = this.byte();
      result += (byte & 0x7f) * shift;
      if (byte < 0x80) return result;
      shift *= 128;
    }
  }
}

// --- Компендиум Foundry ---------------------------------------------------------------------------

export interface FoundryPack {
  /** Записи верхнего уровня; вложенные (предметы существа, страницы журнала) уже собраны внутрь. */
  documents: Json[];
  folders: Json[];
}

/** Вложенные записи: в каком поле родителя лежит список их идентификаторов. */
const EMBEDDED_FIELDS = ['items', 'pages', 'results', 'effects'];

/**
 * Ключи в базе Foundry: `!items!<id>` — запись, `!actors.items!<id существа>.<id предмета>` — вложенная запись,
 * `!folders!<id>` — папка. У родителя вместо вложенных записей хранится список их идентификаторов.
 */
export function readFoundryPack(dir: string): FoundryPack {
  const top = new Map<string, Json>();
  const embedded = new Map<string, Json>();
  const folders: Json[] = [];

  for (const [key, text] of readLevelDb(dir)) {
    const match = /^!([^!]+)!(.+)$/.exec(key);
    if (!match) continue;
    const collection = match[1]!;
    const id = match[2]!;
    let doc: Json;
    try {
      doc = JSON.parse(text) as Json;
    } catch {
      continue;
    }
    if (collection === 'folders') folders.push(doc);
    else if (collection.includes('.')) embedded.set(`${collection.split('.').slice(1).join('.')}!${id}`, doc);
    else top.set(id, doc);
  }

  const resolve = (doc: Json, path: string): void => {
    for (const field of EMBEDDED_FIELDS) {
      const list = doc[field];
      if (!Array.isArray(list) || list.length === 0 || typeof list[0] !== 'string') continue;
      doc[field] = (list as string[])
        .map((childId) => {
          const child = embedded.get(`${field}!${path}.${childId}`);
          if (child) resolve(child, `${path}.${childId}`);
          return child;
        })
        .filter((child): child is Json => child !== undefined);
    }
  };
  for (const [id, doc] of top) resolve(doc, id);

  return { documents: [...top.values()], folders };
}
