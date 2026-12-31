/**
 * Часы кампании : мировое время системы PF2e в секундах, показанное как «День 1, 08:00».
 *
 * Мировое время 0 — это утро первого дня, 08:00: так новая кампания начинается с утра, а у старых кампаний
 * (у них время шло только раундами боя) часы показывают то же утро плюс прошедшие раунды.
 *
 * Календарь Голариона привязан к земному так же, как в системе PF2e:
 * год AR = земной год + 2700, число месяца — то же, месяцы и дни недели идут один к одному
 * (январь — Абадий, понедельник — Лунный день), високосный день — 29 Калистрила, времена года — как в северном
 * полушарии Земли. Первый день кампании («День 1») — земная дата: по умолчанию день, когда кампанию создали.
 * Названия и запись даты — как в русском переводе Foundry pf2e-ru :
 * понедельник, 16 ноября 2026 = «Лунный день, 16 Нэф, 4726 от О.А.».
 *
 * Здесь ничего не зависит от движка: этим же пользуются окно Ложи и телефон.
 */

/** С какого часа начинается первый день. */
export const DAY_START_SECONDS = 8 * 3600;
const DAY = 24 * 3600;
const DAY_MS = DAY * 1000;

/** Летоисчисление кампании: «ar» — Абсаломское (+2700, от О.А.), «ic» — Имперское Тянь-Ся (+5200, ОИ). */
export type CalendarEra = 'ar' | 'ic';

/** Год AR = земной год + 2700. */
export const AR_OFFSET = 2700;
/** Эра «Отсчёт Абсалома» — как в переводе pf2e-ru. */
export const AR_ERA = 'от О.А.';
/** Имперский календарь Тянь-Ся: год = земной год + 5200 (+2500 лет к О.А.). */
export const IC_OFFSET = 5200;
/** Эра от основания империи Изинь. */
export const IC_ERA = 'ОИ';

export function eraConfig(era: CalendarEra = 'ar'): { era: CalendarEra; offset: number; label: string } {
  return era === 'ic' ? { era: 'ic', offset: IC_OFFSET, label: IC_ERA } : { era: 'ar', offset: AR_OFFSET, label: AR_ERA };
}

export interface GolarionMonth {
  /** «Нэф». */
  name: string;
  /** Как месяц пишется в дате: в переводе pf2e-ru — так же, «16 Нэф». */
  genitive: string;
  /** Земной месяц, с которым он совпадает: «ноябрь». */
  earth: string;
}

export const GOLARION_MONTHS: GolarionMonth[] = [
  { name: 'Абадий', genitive: 'Абадий', earth: 'январь' },
  { name: 'Калистрил', genitive: 'Калистрил', earth: 'февраль' },
  { name: 'Фараст', genitive: 'Фараст', earth: 'март' },
  { name: 'Гозран', genitive: 'Гозран', earth: 'апрель' },
  { name: 'Дезнус', genitive: 'Дезнус', earth: 'май' },
  { name: 'Саренит', genitive: 'Саренит', earth: 'июнь' },
  { name: 'Эрастус', genitive: 'Эрастус', earth: 'июль' },
  { name: 'Ародус', genitive: 'Ародус', earth: 'август' },
  { name: 'Рова', genitive: 'Рова', earth: 'сентябрь' },
  { name: 'Ламашан', genitive: 'Ламашан', earth: 'октябрь' },
  { name: 'Нэф', genitive: 'Нэф', earth: 'ноябрь' },
  { name: 'Кутона', genitive: 'Кутона', earth: 'декабрь' },
];

export interface GolarionWeekday {
  /** «Лунный день» — как в переводе pf2e-ru. */
  name: string;
  /** Оригинал: «Moonday». */
  meaning: string;
  /** «понедельник». */
  earth: string;
}

/** С понедельника, как неделя в России. */
export const GOLARION_WEEKDAYS: GolarionWeekday[] = [
  { name: 'Лунный день', meaning: 'Moonday', earth: 'понедельник' },
  { name: 'Трудовой день', meaning: 'Toilday', earth: 'вторник' },
  { name: 'Благостный день', meaning: 'Wealday', earth: 'среда' },
  { name: 'Клятвенный день', meaning: 'Oathday', earth: 'четверг' },
  { name: 'Огненный день', meaning: 'Fireday', earth: 'пятница' },
  { name: 'Звездный день', meaning: 'Starday', earth: 'суббота' },
  { name: 'Солнечный день', meaning: 'Sunday', earth: 'воскресенье' },
];

export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
export const SEASON_LABELS: Record<Season, string> = { winter: 'зима', spring: 'весна', summer: 'лето', autumn: 'осень' };

export interface GolarionDate {
  /** Летоисчисление: 'ar' или 'ic'. */
  era: CalendarEra;
  /** Год AR или IC: 4726 / 7226. */
  year: number;
  /** Месяц, с 1 (Абадий). */
  month: number;
  day: number;
  /** День недели: 0 — Лунный день … 6 — Солнечный день. */
  weekday: number;
  monthName: string;
  weekdayName: string;
  season: Season;
  seasonLabel: string;
  /** «Лунный день, 16 Нэф, 4726 от О.А.» или «Лунный день, 16 Нэф, 7226 ОИ». */
  text: string;
  /** «16 Нэф, 4726 от О.А.» или «16 Нэф, 7226 ОИ». */
  short: string;
  /** Тот же день по-земному, для подсказки: «2026-11-16». */
  earth: string;
}

export interface ClockView {
  /** Мировое время системы, секунды от начала кампании. */
  worldTime: number;
  /** Номер дня кампании, с 1. */
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** «08:00» (с секундами, если они есть: «08:00:06»). */
  time: string;
  /** «День 1». */
  dayText: string;
  /** Выбранное летоисчисление кампании. */
  era: CalendarEra;
  /** Дата по календарю Голариона; null — первый день кампании не задан. */
  date: GolarionDate | null;
  /** Первый день кампании, земная дата «2026-11-16»; null — не задан. */
  start: string | null;
  /** «16 Нэф, 4726 от О.А., 08:00» или «День 1, 08:00», если календаря нет. */
  text: string;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Номер дня от 1 января 1970 по земной дате «ГГГГ-ММ-ДД»; null — дата негодная. */
export function epochDayOf(iso: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return Math.round(ms / DAY_MS);
}

/** Земная дата «ГГГГ-ММ-ДД» по номеру дня от 1 января 1970. */
export function isoOfEpochDay(epochDay: number): string {
  const date = new Date(Math.round(epochDay) * DAY_MS);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Земная дата «ГГГГ-ММ-ДД» по местному времени компьютера (для «сегодня» и даты создания кампании). */
export function localIsoDate(at: number = Date.now()): string {
  const date = new Date(at);
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function seasonOf(month: number): Season {
  if (month === 12 || month <= 2) return 'winter';
  if (month <= 5) return 'spring';
  if (month <= 8) return 'summer';
  return 'autumn';
}

/** Дата Голариона по номеру дня от 1 января 1970. */
export function golarionDate(epochDay: number, era: CalendarEra = 'ar'): GolarionDate {
  const cfg = eraConfig(era);
  const date = new Date(Math.round(epochDay) * DAY_MS);
  const year = date.getUTCFullYear() + cfg.offset;
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  // В JS неделя начинается с воскресенья (0); у нас — с Лунного дня (понедельника).
  const weekday = (date.getUTCDay() + 6) % 7;
  const monthInfo = GOLARION_MONTHS[month - 1]!;
  const weekdayInfo = GOLARION_WEEKDAYS[weekday]!;
  const season = seasonOf(month);
  // Запись даты — как у pf2e-ru: «{день недели}, {число} {месяц}, {год} {эра}».
  const short = `${day} ${monthInfo.genitive}, ${year} ${cfg.label}`;
  return {
    era: cfg.era,
    year,
    month,
    day,
    weekday,
    monthName: monthInfo.name,
    weekdayName: weekdayInfo.name,
    season,
    seasonLabel: SEASON_LABELS[season],
    text: `${weekdayInfo.name}, ${short}`,
    short,
    earth: isoOfEpochDay(epochDay),
  };
}

/** Номер дня от 1 января 1970 по дате Голариона; null — такого дня нет (например, 30 Калистрила). */
export function epochDayOfGolarion(year: number, month: number, day: number, era: CalendarEra = 'ar'): number | null {
  const earthYear = Math.trunc(year) - eraConfig(era).offset;
  if (!Number.isFinite(earthYear) || earthYear < 1 || earthYear > 9999) return null;
  return epochDayOf(`${String(earthYear).padStart(4, '0')}-${pad(Math.trunc(month))}-${pad(Math.trunc(day))}`);
}

/** Сколько дней в месяце Голариона (Калистрил високосного года — 29). */
export function golarionMonthDays(year: number, month: number, era: CalendarEra = 'ar'): number {
  return new Date(Date.UTC(Math.trunc(year) - eraConfig(era).offset, Math.trunc(month), 0)).getUTCDate();
}

/** Часы кампании. start — первый день кампании земной датой; без него — только «День N». */
export function clockView(worldTime: number, start: string | null = null, era: CalendarEra = 'ar'): ClockView {
  const cfg = eraConfig(era);
  const time = Math.max(0, Math.trunc(Number(worldTime) || 0));
  const absolute = time + DAY_START_SECONDS;
  const day = Math.floor(absolute / DAY) + 1;
  const inDay = absolute % DAY;
  const hours = Math.floor(inDay / 3600);
  const minutes = Math.floor((inDay % 3600) / 60);
  const seconds = inDay % 60;
  const clock = `${pad(hours)}:${pad(minutes)}${seconds ? `:${pad(seconds)}` : ''}`;
  const startDay = epochDayOf(start);
  const date = startDay === null ? null : golarionDate(startDay + day - 1, cfg.era);
  return {
    worldTime: time,
    day,
    hours,
    minutes,
    seconds,
    time: clock,
    dayText: `День ${day}`,
    era: cfg.era,
    date,
    start: startDay === null ? null : isoOfEpochDay(startDay),
    text: `${date ? date.short : `День ${day}`}, ${clock}`,
  };
}

/** Мировое время для дня и часа на часах: обратное к clockView. */
export function worldTimeAt(day: number, hours: number, minutes: number): number {
  const d = Math.max(1, Math.trunc(Number(day) || 1));
  const h = Math.min(23, Math.max(0, Math.trunc(Number(hours) || 0)));
  const m = Math.min(59, Math.max(0, Math.trunc(Number(minutes) || 0)));
  return (d - 1) * DAY + h * 3600 + m * 60 - DAY_START_SECONDS;
}

/** Номер дня кампании для даты Голариона; null — даты нет или она раньше первого дня. */
export function campaignDayOf(start: string | null, year: number, month: number, day: number, era: CalendarEra = 'ar'): number | null {
  const startDay = epochDayOf(start);
  const target = epochDayOfGolarion(year, month, day, era);
  if (startDay === null || target === null) return null;
  const number = target - startDay + 1;
  return number >= 1 ? number : null;
}

/** «+1 мин», «+10 мин», «+1 ч», «+1 ч 30 мин», «+2 дн». */
export function durationText(seconds: number): string {
  let rest = Math.max(0, Math.trunc(Number(seconds) || 0));
  const days = Math.floor(rest / DAY);
  rest -= days * DAY;
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  const secs = rest - minutes * 60;
  const parts = [days ? `${days} дн` : '', hours ? `${hours} ч` : '', minutes ? `${minutes} мин` : '', secs ? `${secs} с` : ''].filter(Boolean);
  return `+${parts.join(' ') || '0 мин'}`;
}
