import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, freemem, hostname, networkInterfaces, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { APP_VERSION } from '@lodge/core';
import type { DiagnosticEvent, PhoneReport, ReportFacts } from '@lodge/sync';
import type { NetworkHint, PhoneDeviceView, ReceivedReport } from '../shared/types';

/**
 * Диагностические отчёты для разбора ошибок.
 * Кнопка «Сохранить отчёт» в Ложе и кнопка «Отправить отчёт Ведущему» на телефоне
 * кладут файлы в одну папку — <repo>\Otchety, пока Ложа запускается из папки проекта.
 */
export function reportsDir(): string {
  // Из папки проекта: app\apps\lodge -> три уровня вверх. У установленной программы — рядом с её данными.
  return app.isPackaged ? join(app.getPath('userData'), 'Otchety') : resolve(app.getAppPath(), '../../..', 'Otchety');
}

export interface LodgeReportInput {
  startupMs: number | null;
  memoryMb: number;
  port: number;
  code: string;
  serverError: string | null;
  hosts: string[];
  devices: PhoneDeviceView[];
  network?: NetworkHint[];
  received: ReceivedReport[];
  events: DiagnosticEvent[];
  /** Движок правил и открытая кампания. */
  engine?: { status: { ready: boolean; error: string | null; version: string; startMs: number | null }; campaign: string | null; actors: number };
}

export function saveLodgeReport(input: LodgeReportInput): string {
  const now = new Date();
  const facts: ReportFacts = {
    'Версия Ложи': APP_VERSION,
    'Electron / Node / Chrome': `${process.versions.electron} / ${process.versions.node} / ${process.versions.chrome}`,
    'Windows': `${release()} (${arch()})`,
    'Имя компьютера': hostname(),
    'Процессор': `${cpus()[0]?.model.trim() ?? '?'} × ${cpus().length}`,
    'Память компьютера, МБ': `${mb(totalmem())} всего, ${mb(freemem())} свободно`,
    'Запуск до готового окна, мс': input.startupMs,
    'Память Ложи, МБ': input.memoryMb,
    'Ложа работает, мин': Math.round(process.uptime() / 60),
    'Движок правил': input.engine ? (input.engine.status.ready ? `PF2e ${input.engine.status.version}, запуск ${input.engine.status.startMs} мс` : (input.engine.status.error ?? 'ещё запускается')) : 'нет сведений',
    'Кампания': input.engine?.campaign ? `«${input.engine.campaign}», актёров: ${input.engine.actors}` : 'не открыта',
  };
  const network: ReportFacts = {
    'Порт': input.port,
    'Код сессии': input.code,
    'Ошибка сервера': input.serverError ?? 'нет',
    'Адреса в QR-коде': input.hosts.join(', ') || 'нет',
  };
  for (const [name, list] of Object.entries(networkInterfaces())) {
    const addresses = (list ?? []).filter((item) => item.family === 'IPv4' && !item.internal).map((item) => item.address);
    if (addresses.length > 0) network[`Адаптер «${name}»`] = addresses.join(', ');
  }

  const lines = [
    `# Отчёт Ложи — ${stamp(now)}`,
    '',
    '## 1. Программа и компьютер',
    '',
    ...factsTable(facts),
    '',
    '## 2. Сеть',
    '',
    ...factsTable(network),
    '',
    ...(input.network?.length ? ['Подсказки по сети:', '', ...input.network.map((hint, i) => `${i + 1}. [${hint.level}] ${hint.text}${hint.fix ? ` — ${hint.fix}` : ''}`), ''] : []),
    '## 3. Телефоны',
    '',
    ...(input.devices.length === 0
      ? ['Ни одного телефона не запомнено.']
      : table(
          ['№', 'Телефон', 'На связи', 'Адрес', 'Персонаж', 'Приложение'],
          input.devices.map((d, i) => [i + 1, d.name, d.online && d.since ? `да, с ${clock(d.since)}` : `нет, был ${d.lastSeenAt ? clock(d.lastSeenAt) : '—'}`, d.address, d.actorName ?? '—', d.appVersion]),
        )),
    '',
    '## 4. Отчёты с телефонов за этот запуск',
    '',
    ...(input.received.length === 0
      ? ['Не приходили.']
      : table(
          ['№', 'Телефон', 'Когда', 'Файл'],
          input.received.map((r, i) => [i + 1, r.device, clock(r.at), r.file]),
        )),
    '',
    '## 5. Журнал',
    '',
    ...eventLines(input.events),
    '',
  ];
  return write(`lozha_${fileStamp(now)}.md`, lines);
}

export function savePhoneReport(device: { name: string; address: string }, report: PhoneReport): string {
  const now = new Date();
  const lines = [
    `# Отчёт телефона «${device.name}» — ${stamp(now)}`,
    '',
    '## 1. Телефон',
    '',
    ...factsTable({
      'Версия Путеискателя': report.appVersion,
      'Адрес в сети': device.address,
      'Отчёт собран на телефоне': stamp(new Date(report.createdAt)),
      ...report.device,
    }),
    '',
    '## 2. Связь',
    '',
    ...factsTable(report.link),
    '',
    '## 3. Замеры',
    '',
    ...factsTable(report.metrics),
    '',
    '## 4. Проверка базы данных',
    '',
    ...probeLines(report.dbProbe as PhoneProbe | null),
    '',
    '## 5. Журнал',
    '',
    ...eventLines(report.events),
    '',
  ];
  const name = device.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'telefon';
  return write(`telefon_${name}_${fileStamp(now)}.md`, lines);
}

/** Проверка базы на ноутбуке и на телефоне отдаёт похожие данные — печатаем их одним способом. */
interface PhoneProbe {
  ok?: boolean;
  error?: string;
  queries?: { label: string; rows: number; ms: number }[];
  [key: string]: unknown;
}

function probeLines(probe: PhoneProbe | null): string[] {
  if (!probe) return ['Не запускалась.'];
  if (!probe.ok) return [`Не прошла: ${probe.error ?? 'причина неизвестна'}`];
  const facts: ReportFacts = {};
  for (const [key, value] of Object.entries(probe)) {
    if (key === 'ok' || key === 'queries') continue;
    if (typeof value === 'number') facts[PROBE_LABELS[key] ?? key] = round(value);
    else if (typeof value === 'string' || typeof value === 'boolean') facts[PROBE_LABELS[key] ?? key] = value;
  }
  const queries = Array.isArray(probe.queries) ? probe.queries : [];
  return [
    ...factsTable(facts),
    '',
    ...table(
      ['№', 'Запрос', 'Строк', 'Время, мс'],
      queries.map((q, i) => [i + 1, String(q.label), Number(q.rows), round(Number(q.ms))]),
    ),
  ];
}

const PROBE_LABELS: Record<string, string> = {
  engine: 'Движок',
  sqliteVersion: 'Версия SQLite',
  fts5: 'Полнотекстовый поиск',
  records: 'Записей',
  readFilesMs: 'Чтение файлов с диска, мс',
  loadJsonMs: 'Чтение файла, мс',
  insertMs: 'Запись в базу, мс',
  fileSizeMb: 'Размер файла базы, МБ',
};

function eventLines(events: DiagnosticEvent[]): string[] {
  if (events.length === 0) return ['Пусто.'];
  const kinds = { info: '', warn: 'внимание', error: 'ОШИБКА' };
  return table(
    ['Время', 'Вид', 'Событие'],
    events.map((e) => [clock(e.at, true), kinds[e.kind] ?? '', e.text]),
  );
}

function factsTable(facts: ReportFacts): string[] {
  const rows = Object.entries(facts).map(([key, value], i) => [i + 1, key, value === null ? '—' : String(value)]);
  return rows.length === 0 ? ['Нет данных.'] : table(['№', 'Что', 'Значение'], rows);
}

function table(head: string[], rows: (string | number | boolean)[][]): string[] {
  const cell = (value: string | number | boolean): string =>
    String(value === true ? 'да' : value === false ? 'нет' : value)
      .replace(/\|/g, '/')
      .replace(/\s*\n\s*/g, ' ');
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)];
}

function write(name: string, lines: string[]): string {
  const dir = reportsDir();
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}

const two = (n: number): string => String(n).padStart(2, '0');
const mb = (bytes: number): number => Math.round(bytes / (1024 * 1024));
const round = (value: number): number => (Math.abs(value) < 10 ? Math.round(value * 100) / 100 : Math.round(value));

function stamp(date: Date): string {
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()} ${clock(date.getTime(), true)}`;
}

function clock(at: number, seconds = false): string {
  const date = new Date(at);
  return `${two(date.getHours())}:${two(date.getMinutes())}${seconds ? ':' + two(date.getSeconds()) : ''}`;
}

function fileStamp(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}_${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`;
}
