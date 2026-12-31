/**
 * Устройство базы библиотеки (library.db).
 *
 * База собирается загрузчиком целиком и во время игры только читается. Поэтому менять её устройство
 * дёшево: поднял номер версии — база пересобирается заново, переносить старые данные не нужно.
 */
export const SCHEMA_VERSION = 4;

export const SCHEMA_SQL = `
-- Сведения о самой базе: версия устройства, версия данных PF2e и перевода, когда собрана.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- Компендиумы: откуда взята каждая запись.
CREATE TABLE packs (
  id        TEXT PRIMARY KEY,      -- 'pf2e.spells-srd' — как в ссылках @UUID[Compendium.pf2e.spells-srd…]
  name      TEXT NOT NULL,         -- 'spells-srd'
  origin    TEXT NOT NULL,         -- 'pf2e' или имя модуля
  doc_type  TEXT NOT NULL,         -- Item, Actor, JournalEntry, RollTable
  label     TEXT NOT NULL,         -- название для показа: русское, если переведено
  label_en  TEXT NOT NULL,
  grp       TEXT,                  -- группа в навигаторе: Bestiaries / Adventure Paths
  player    INTEGER NOT NULL,      -- 1 — нужен игроку, попадает в базу Путеискателя
  count     INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Книги-источники.
CREATE TABLE sources (
  id        INTEGER PRIMARY KEY,
  title     TEXT NOT NULL UNIQUE,
  remaster  INTEGER NOT NULL,      -- 1 — книга ремастера
  count     INTEGER NOT NULL DEFAULT 0
);

-- Каждая запись библиотеки.
CREATE TABLE documents (
  id          INTEGER PRIMARY KEY,
  uuid        TEXT NOT NULL UNIQUE, -- 'Compendium.pf2e.spells-srd.Item.<doc_id>' — по нему работают ссылки в текстах
  pack        TEXT NOT NULL REFERENCES packs(id),
  doc_id      TEXT NOT NULL,        -- идентификатор внутри компендиума
  doc_type    TEXT NOT NULL,        -- Item, Actor, JournalEntry, RollTable
  type        TEXT NOT NULL,        -- spell, feat, weapon, npc, hazard…
  kind        TEXT NOT NULL,        -- раздел навигатора: spell, feat, equipment, creature, hazard, action…
  slug        TEXT,
  name        TEXT NOT NULL,        -- для показа: русское, если переведено
  name_en     TEXT NOT NULL,
  sort_name   TEXT NOT NULL,        -- для сортировки по алфавиту: строчными, «ё» как «е»
  translated  INTEGER NOT NULL,     -- 0 — перевода нет, 1 — только название, 2 — название и описание
  level       INTEGER,              -- уровень; для заклинаний — ранг
  rarity      TEXT,                 -- common, uncommon, rare, unique
  category    TEXT,                 -- зависит от раздела: вид черты, вид предмета, вид заклинания, размер существа
  source_id   INTEGER REFERENCES sources(id),
  remaster    INTEGER NOT NULL DEFAULT 0,
  img         TEXT,                 -- путь иконки
  folder      TEXT,                 -- папка внутри компендиума: «Родословная / Эльф»
  data        TEXT NOT NULL,        -- запись целиком, английский оригинал (JSON)
  ru          TEXT                  -- накладка перевода (JSON), см. patch.ts
);
CREATE INDEX documents_kind_name  ON documents(kind, sort_name);
CREATE INDEX documents_kind_level ON documents(kind, level, sort_name);
CREATE INDEX documents_pack       ON documents(pack, doc_id);
CREATE INDEX documents_pack_name  ON documents(pack, name_en); -- ссылки в английских текстах идут по названию
CREATE INDEX documents_slug       ON documents(kind, slug);
CREATE INDEX documents_source     ON documents(source_id);

-- Многозначные свойства для фильтров: признаки, обычаи магии, типы урона и т. п.
CREATE TABLE document_tags (
  doc_id  INTEGER NOT NULL REFERENCES documents(id),
  tag     TEXT NOT NULL,           -- trait, tradition, language…
  value   TEXT NOT NULL,
  PRIMARY KEY (tag, value, doc_id)
) WITHOUT ROWID;
CREATE INDEX document_tags_doc ON document_tags(doc_id);

-- Заклинания.
CREATE TABLE spell_index (
  doc_id     INTEGER PRIMARY KEY REFERENCES documents(id),
  rank       INTEGER NOT NULL,
  spell_kind TEXT NOT NULL,        -- cantrip, focus, ritual, spell
  time       TEXT,                 -- время сотворения: 1, 2, 3, reaction, free, 1 minute…
  save       TEXT,                 -- fortitude, reflex, will
  sustained  INTEGER NOT NULL DEFAULT 0,
  range      TEXT,
  area       TEXT                  -- burst 20, cone 30…
);
CREATE INDEX spell_index_rank ON spell_index(rank, spell_kind);

-- Снаряжение.
CREATE TABLE equipment_index (
  doc_id     INTEGER PRIMARY KEY REFERENCES documents(id),
  item_type  TEXT NOT NULL,        -- weapon, armor, shield, equipment, consumable, ammo, treasure, backpack, kit
  subtype    TEXT,                 -- категория оружия или доспеха, вид расходника
  grp        TEXT,                 -- группа оружия или доспеха
  base_item  TEXT,
  price_cp   INTEGER,              -- цена в медных монетах
  bulk       REAL,
  usage      TEXT,
  hands      INTEGER
);
CREATE INDEX equipment_index_type  ON equipment_index(item_type, subtype);
CREATE INDEX equipment_index_price ON equipment_index(price_cp);

-- Черты и особенности.
CREATE TABLE feat_index (
  doc_id        INTEGER PRIMARY KEY REFERENCES documents(id),
  feat_category TEXT NOT NULL,     -- ancestry, class, skill, general, bonus, classfeature…
  action_type   TEXT,              -- passive, action, reaction, free
  actions       INTEGER,
  prerequisites TEXT               -- предпосылки одной строкой, для показа в списке
);
CREATE INDEX feat_index_category ON feat_index(feat_category);

-- Существа и ловушки.
CREATE TABLE creature_index (
  doc_id      INTEGER PRIMARY KEY REFERENCES documents(id),
  size        TEXT,
  hp          INTEGER,
  ac          INTEGER,
  perception  INTEGER,
  fortitude   INTEGER,
  reflex      INTEGER,
  will        INTEGER,
  complex     INTEGER              -- для ловушек: 1 — сложная
);

-- Признаки: название и описание на двух языках.
CREATE TABLE traits (
  slug            TEXT PRIMARY KEY,
  label           TEXT NOT NULL,   -- для показа: русское, если переведено
  label_en        TEXT NOT NULL,
  description     TEXT,
  description_en  TEXT
) WITHOUT ROWID;

-- Слова и фразы интерфейса из системы PF2e и её перевода: названия навыков, типов урона, подписи правил.
CREATE TABLE strings (
  key  TEXT PRIMARY KEY,           -- 'PF2E.TraitFire'
  en   TEXT NOT NULL,
  ru   TEXT
) WITHOUT ROWID;

-- Правки терминов Ведущего поверх перевода. Изначально пусто.
CREATE TABLE term_overrides (
  term         TEXT PRIMARY KEY,   -- как написано в переводе
  replacement  TEXT NOT NULL
) WITHOUT ROWID;

-- Каталог болезней, ядов и проклятий (GM Core + яды/заклинания + способности существ).
CREATE TABLE afflictions (
  id          TEXT PRIMARY KEY,
  uuid        TEXT,
  kind        TEXT NOT NULL,         -- disease, poison, curse
  name        TEXT NOT NULL,
  name_en     TEXT NOT NULL,
  sort_name   TEXT NOT NULL,
  level       INTEGER,
  dc          INTEGER NOT NULL,
  save        TEXT NOT NULL,         -- fortitude, reflex, will
  virulent    INTEGER NOT NULL DEFAULT 0,
  source_name TEXT,
  data        TEXT NOT NULL          -- JSON ParsedAffliction
) WITHOUT ROWID;
CREATE INDEX afflictions_kind_sort ON afflictions(kind, sort_name);
CREATE INDEX afflictions_level ON afflictions(level, sort_name);

-- Полнотекстовый поиск по названиям и текстам на двух языках. Номер строки = documents.id.
CREATE VIRTUAL TABLE search USING fts5(
  name, name_en, body, body_en,
  content = '',
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3 4'
);
`;
