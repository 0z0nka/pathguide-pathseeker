/**
 * Каталог болезней, ядов и проклятий.
 *
 * Содержит классические болезни и проклятия Основной книги Ведущего (GM Core) на русском языке
 * и поиск по таблице afflictions базы правил (куда также попадают яды, заклинания и недуги существ).
 */
import type { AfflictionKind, AfflictionSave, ParsedAffliction } from './affliction-parse.ts';
import type { SqlReader } from './engine-source.ts';
import { plainName } from './query.ts';

export interface AfflictionCatalogEntry {
  id: string;
  uuid: string | null;
  kind: AfflictionKind;
  name: string;
  nameEn: string;
  level: number | null;
  dc: number;
  save: AfflictionSave;
  virulent: boolean;
  sourceName: string | null;
  affliction: ParsedAffliction;
}

const DAY = 86400;
const HOUR = 3600;
const MIN = 60;

function builtin(
  id: string,
  kind: AfflictionKind,
  name: string,
  nameEn: string,
  level: number,
  dc: number,
  save: AfflictionSave,
  options: {
    virulent?: boolean;
    onsetSeconds?: number | null;
    onsetText?: string;
    maxDurationSeconds?: number | null;
    maxDurationText?: string;
    stages: ParsedAffliction['stages'];
  },
): AfflictionCatalogEntry {
  return {
    id,
    uuid: null,
    kind,
    name,
    nameEn,
    level,
    dc,
    save,
    virulent: Boolean(options.virulent),
    sourceName: 'Основная книга Ведущего',
    affliction: {
      name,
      kind,
      save,
      dc,
      virulent: Boolean(options.virulent),
      onsetSeconds: options.onsetSeconds ?? null,
      onsetText: options.onsetText ?? '',
      maxDurationSeconds: options.maxDurationSeconds ?? null,
      maxDurationText: options.maxDurationText ?? '',
      stages: options.stages,
      sourceUuid: null,
    },
  };
}

/** Классические болезни и проклятия PF2e GM Core, отсутствующие как отдельные записи предметов в базе Foundry. */
export const BUILTIN_AFFLICTIONS: AfflictionCatalogEntry[] = [
  builtin('gm-scarlet-fever', 'disease', 'Скарлатина', 'Scarlet Fever', 1, 13, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [], damage: null, text: 'Носитель (симптомов нет, но может заражать других)' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 1 }], damage: null, text: 'Ослаблен 1' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }], damage: null, text: 'Ослаблен 2; не может говорить громче шёпота' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть' },
    ],
  }),
  builtin('gm-tetanus', 'disease', 'Столбняк', 'Tetanus', 1, 14, 'fortitude', {
    onsetSeconds: 10 * DAY,
    onsetText: '10 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'clumsy', value: 1 }], damage: null, text: 'Неуклюж 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'clumsy', value: 2 }], damage: null, text: 'Неуклюж 2; судороги при речевых и сложных действиях' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'paralyzed' }], damage: null, text: 'Парализован; спазмы челюсти (не может говорить)' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть' },
    ],
  }),
  builtin('gm-tuberculosis', 'disease', 'Чахотка (Туберкулёз)', 'Tuberculosis', 1, 15, 'fortitude', {
    virulent: true,
    onsetSeconds: 7 * DAY,
    onsetText: '1 нед.',
    stages: [
      { stage: 1, durationSeconds: 7 * DAY, durationText: '1 нед.', conditions: [], damage: null, text: 'Носитель (симптомов нет, но кашель заразен)' },
      { stage: 2, durationSeconds: 7 * DAY, durationText: '1 нед.', conditions: [{ slug: 'fatigued' }], damage: '2d6 slashing', text: 'Утомлён; мучительный кашель с 2d6 рубящего урона' },
      { stage: 3, durationSeconds: 7 * DAY, durationText: '1 нед.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'fatigued' }], damage: null, text: 'Ослаблен 2; не может восстанавливаться от состояния «Утомлён»' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [{ slug: 'unconscious' }], damage: null, text: 'Без сознания' },
      { stage: 5, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть' },
    ],
  }),
  builtin('gm-filth-fever', 'disease', 'Грязная лихорадка', 'Filth Fever', 2, 14, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }], damage: null, text: 'Тошнота 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }, { slug: 'slowed', value: 1 }], damage: null, text: 'Тошнота 1 и замедлен 1' },
      { stage: 3, durationSeconds: null, durationText: '', conditions: [{ slug: 'unconscious' }], damage: null, text: 'Без сознания' },
    ],
  }),
  builtin('gm-malaria', 'disease', 'Малярия', 'Malaria', 2, 16, 'fortitude', {
    onsetSeconds: 10 * DAY,
    onsetText: '10 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }], damage: null, text: 'Тошнота 1; приступ жара на 1 час' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 2 }, { slug: 'fatigued' }], damage: null, text: 'Тошнота 2, утомлён' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 2 }, { slug: 'drained', value: 2 }], damage: null, text: 'Тошнота 2, истончён 2, бред' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [{ slug: 'unconscious' }], damage: null, text: 'Без сознания; риск смерти без ухода' },
    ],
  }),
  builtin('gm-dysentery', 'disease', 'Дизентерия', 'Dysentery', 3, 16, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }], damage: null, text: 'Тошнота 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }, { slug: 'fatigued' }], damage: null, text: 'Тошнота 1 и утомлён' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 2 }, { slug: 'drained', value: 1 }], damage: null, text: 'Тошнота 2, истончён 1, сильное обезвоживание' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [{ slug: 'unconscious' }], damage: null, text: 'Без сознания' },
    ],
  }),
  builtin('gm-bog-rot', 'disease', 'Болотная гниль', 'Bog Rot', 3, 16, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'clumsy', value: 1 }], damage: null, text: 'Неуклюж 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'clumsy', value: 2 }], damage: null, speedPenalty: { value: -10, type: 'status' }, text: 'Неуклюж 2; штраф −10 фт к скорости' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'clumsy', value: 2 }, { slug: 'drained', value: 2 }], damage: null, text: 'Неуклюж 2 и истончён 2' },
    ],
  }),
  builtin('gm-bubonic-plague', 'disease', 'Бубонная чума', 'Bubonic Plague', 3, 17, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }], damage: null, text: 'Утомлён' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'fatigued' }], damage: '1d6 persistent bleed', text: 'Ослаблен 2, утомлён, вскрываются бубоны' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 3 }, { slug: 'fatigued' }], damage: '2d6 persistent bleed', text: 'Ослаблен 3, утомлён, 2d6 продолжительного урона' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть' },
    ],
  }),
  builtin('gm-corpse-fever', 'disease', 'Трупная лихорадка', 'Corpse Fever', 4, 18, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'sickened', value: 1 }], damage: null, text: 'Тошнота 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 1 }, { slug: 'sickened', value: 2 }], damage: null, text: 'Тошнота 2, ослаблен 1' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'sickened', value: 2 }], damage: null, text: 'Тошнота 2, ослаблен 2, отказ органов' },
    ],
  }),
  builtin('gm-ghoul-fever', 'disease', 'Лихорадка упыря', 'Ghoul Fever', 5, 20, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [], damage: null, text: 'Носитель' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [], damage: '3d8 void', text: '3d8 урона пустотой; ОЗ от этого урона нельзя вылечить до излечения болезни' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }], damage: '3d8 void', text: 'Утомлён и 3d8 урона пустотой' },
      { stage: 4, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть; в полночь восстаёт упырём' },
    ],
  }),
  builtin('gm-blinding-sickness', 'disease', 'Слепящая хворь', 'Blinding Sickness', 7, 22, 'fortitude', {
    onsetSeconds: DAY,
    onsetText: '1 дн.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 1 }], damage: null, text: 'Ослаблен 1' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'dazzled' }], damage: null, text: 'Ослаблен 2 и рассеян' },
      { stage: 3, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'blinded' }], damage: null, text: 'Ослаблен 2 и ослеплён (слепота остаётся до снятия магии/исцеления)' },
    ],
  }),
  builtin('gm-mummy-rot', 'disease', 'Гниль мумии', 'Mummy Rot', 8, 24, 'fortitude', {
    onsetSeconds: MIN,
    onsetText: '1 мин.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'drained', value: 1 }], damage: '3d6 void', text: 'Истончён 1 и 3d6 урона пустотой; магия лечения требует противодействия КС 24' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'drained', value: 2 }], damage: '4d6 void', text: 'Истончён 2 и 4d6 урона пустотой; тело покрывается песком и прахом' },
      { stage: 3, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть; тело рассыпается в пыль' },
    ],
  }),
  builtin('gm-curse-outcast', 'curse', 'Проклятие неудачника', 'Curse of the Outcast', 1, 15, 'will', {
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [], damage: null, text: 'Штраф состояния −2 ко всем проверкам Дипломатии, Обмана и Выступления' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'frightened', value: 1 }], damage: null, text: 'Напуган 1 среди незнакомцев; животные и обыватели неприязненны' },
    ],
  }),
  builtin('gm-curse-thirst', 'curse', 'Проклятие вечной жажды', 'Curse of Perpetual Thirst', 2, 16, 'fortitude', {
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }], damage: null, text: 'Утомлён; никакое питьё не утоляет жажду' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }, { slug: 'sickened', value: 1 }], damage: null, text: 'Утомлён и тошнота 1; не может пользоваться зельями без проверки Стойкости' },
    ],
  }),
  builtin('gm-curse-werecreature', 'curse', 'Проклятие оборотня', 'Curse of the Werecreature', 3, 18, 'fortitude', {
    stages: [
      { stage: 1, durationSeconds: 28 * DAY, durationText: '1 мес.', conditions: [], damage: null, text: 'Бессонница и кошмары; в полнолуние теряет контроль и превращается в зверя-оборотня' },
      { stage: 2, durationSeconds: 28 * DAY, durationText: '1 мес.', conditions: [{ slug: 'fatigued' }], damage: null, text: 'Утомлён после каждой полной луны; вспышки ярости в стрессе' },
    ],
  }),
  builtin('gm-curse-nightmares', 'curse', 'Проклятие кошмаров', 'Curse of Nightmares', 4, 19, 'will', {
    onsetSeconds: HOUR * 8,
    onsetText: '8 ч.',
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }], damage: null, text: 'Утомлён: кошмары не дают выспаться (отдых не снимает усталость)' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'fatigued' }, { slug: 'stupefied', value: 1 }], damage: '2d6 mental', text: 'Утомлён, одурманен 1, 2d6 ментального урона при пробуждении' },
    ],
  }),
  builtin('gm-curse-aging', 'curse', 'Проклятие старения', 'Curse of Aging', 6, 22, 'fortitude', {
    stages: [
      { stage: 1, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 1 }, { slug: 'clumsy', value: 1 }], damage: null, text: 'Ослаблен 1, неуклюж 1; тело стремительно дряхлеет' },
      { stage: 2, durationSeconds: DAY, durationText: '1 дн.', conditions: [{ slug: 'enfeebled', value: 2 }, { slug: 'clumsy', value: 2 }, { slug: 'drained', value: 1 }], damage: null, text: 'Ослаблен 2, неуклюж 2, истончён 1' },
      { stage: 3, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Смерть от старости' },
    ],
  }),
];

/** Поиск и фильтрация болезней, ядов и проклятий из базы правил (с запасным списком GM Core). */
export function queryAfflictions(
  db: SqlReader | null | undefined,
  filter: { query?: string; kind?: AfflictionKind | 'all'; maxLevel?: number | null; limit?: number } = {},
): AfflictionCatalogEntry[] {
  const limit = Math.max(1, Math.min(300, Math.trunc(filter.limit ?? 120)));
  const wantKind = filter.kind && filter.kind !== 'all' ? filter.kind : null;
  const maxLevel = typeof filter.maxLevel === 'number' && Number.isFinite(filter.maxLevel) ? Math.trunc(filter.maxLevel) : null;
  const tokens = plainName(filter.query ?? '').split(/\s+/).filter(Boolean);

  const matches = (entry: { name: string; nameEn: string; kind: string; level: number | null; sourceName: string | null }): boolean => {
    if (wantKind && entry.kind !== wantKind) return false;
    if (maxLevel !== null && entry.level !== null && entry.level > maxLevel) return false;
    if (!tokens.length) return true;
    const hay = `${plainName(entry.name)} ${entry.nameEn.toLowerCase()} ${plainName(entry.sourceName ?? '')}`;
    return tokens.every((tok) => hay.includes(tok));
  };

  let hasTable = false;
  if (db) {
    try {
      hasTable = Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'afflictions'").get());
    } catch {
      hasTable = false;
    }
  }
  if (!hasTable || !db) {
    return BUILTIN_AFFLICTIONS.filter(matches).slice(0, limit);
  }

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (wantKind) {
    where.push('kind = ?');
    params.push(wantKind);
  }
  if (maxLevel !== null) {
    where.push('(level IS NULL OR level <= ?)');
    params.push(maxLevel);
  }
  const sql = `SELECT id, uuid, kind, name, name_en AS nameEn, level, dc, save, virulent, source_name AS sourceName, data
               FROM afflictions${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
               ORDER BY level IS NULL, level, sort_name < 'а', sort_name`;
  const rows = db.prepare(sql).all(...params) as {
    id: string;
    uuid: string | null;
    kind: AfflictionKind;
    name: string;
    nameEn: string;
    level: number | null;
    dc: number;
    save: AfflictionSave;
    virulent: number;
    sourceName: string | null;
    data: string;
  }[];

  const result: AfflictionCatalogEntry[] = [];
  for (const row of rows) {
    if (!matches(row)) continue;
    try {
      const affliction = JSON.parse(row.data) as ParsedAffliction;
      result.push({
        id: row.id,
        uuid: row.uuid,
        kind: row.kind,
        name: row.name,
        nameEn: row.nameEn,
        level: row.level,
        dc: row.dc,
        save: row.save,
        virulent: Boolean(row.virulent),
        sourceName: row.sourceName,
        affliction,
      });
      if (result.length >= limit) break;
    } catch {
      // повреждённую запись пропускаем
    }
  }
  return result;
}
