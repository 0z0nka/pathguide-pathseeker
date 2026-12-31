/**
 * Общее для карты и часов без движка правил: этим пользуется окно Ложи (рисование карты, линейка, часы)
 * и сам движок (укрытие при броске). Ничего отсюда не тянет за собой код системы PF2e.
 */
export * from './geometry.ts';
export { AR_ERA, AR_OFFSET, IC_ERA, IC_OFFSET, campaignDayOf, clockView, durationText, epochDayOf, epochDayOfGolarion, eraConfig, golarionDate, golarionMonthDays, GOLARION_MONTHS, GOLARION_WEEKDAYS, isoOfEpochDay, localIsoDate, SEASON_LABELS, worldTimeAt, DAY_START_SECONDS, type CalendarEra, type ClockView, type GolarionDate, type Season } from '../engine/clock.ts';
