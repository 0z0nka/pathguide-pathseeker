/**
 * Исправления данных усиления заклинаний: сравнение данных системы PF2e (heightening) с текстом заклинания
 * (строки «Heightened»). Текст берётся из книги, поэтому при расхождении данные подправляются при чтении
 * записи движком без пересборки библиотеки. От данных зависят урон кнопки «урон», «Урон на N ранге»
 * в карточке и размер области; текст карточки берётся из описания.
 */

type Json = Record<string, any>;

const interval = (step: number, damage?: Record<string, string>) => (system: Json): void => {
  const current = (system['heightening'] ?? {}) as Json;
  system['heightening'] = { ...current, type: 'interval', interval: step, damage: { ...(current['damage'] ?? {}), ...(damage ?? {}) } };
};

/** Перенести усиление «на ранге N» на другой ранг: { 2: 4 } — то, что в данных на 2 ранге, по тексту — на 4. */
const moveLevels = (moves: Record<number, number>) => (system: Json): void => {
  const levels = { ...((system['heightening']?.levels ?? {}) as Json) };
  for (const [from, to] of Object.entries(moves)) {
    if (!(from in levels)) continue;
    levels[String(to)] = levels[from];
    delete levels[from];
  }
  system['heightening'] = { ...system['heightening'], levels };
};

/** Разные режимы одной атаки или области сохраняются как обычные варианты Foundry. */
function damageModes(system: Json, modes: {
  label: string; type: string; formula: string; area?: { type: string; value: number };
  healing?: boolean; step?: string; range?: string; save?: 'fortitude' | 'reflex' | null; persistent?: string; target?: string; traits?: string[];
}[], step?: string) {
  const part = (formula: string, type: string, persistent = false, healing = false) => ({
    applyMod: false, category: persistent ? 'persistent' : null, formula, kinds: [healing ? 'healing' : 'damage'], materials: [], type,
  });
  const first = modes[0]!;
  system.damage = { '0': part(first.formula, first.type, false, first.healing) };
  system.overlays = {};
  if (step) system.heightening = { type: 'interval', interval: 1, damage: { '0': step } };
  modes.forEach((mode, i) => {
    const id = 'LodgeMode' + String(i + 1).padStart(7, '0');
    system.overlays[id] = { _id: id, overlayType: 'override', sort: i + 1, name: mode.label,
      system: {
        damage: { '0': part(mode.formula, mode.type, false, mode.healing), ...(mode.persistent ? { '1': part(mode.persistent, mode.type, true) } : {}) },
        ...(mode.range ? { range: { value: mode.range } } : {}),
        ...(mode.step ? { heightening: { type: 'interval', interval: 1, damage: { '0': mode.step } } } : {}),
        ...(mode.area ? { area: mode.area, range: { value: mode.area.type === 'burst' ? '120 feet' : '' } } : {}),
        ...(mode.save !== undefined ? { defense: mode.save ? { save: { basic: true, statistic: mode.save } } : null } : {}),
        ...(mode.target ? { target: { value: mode.target } } : {}),
        ...(mode.traits ? { traits: { value: [...new Set([...(system.traits?.value ?? []), ...mode.traits])] } } : {}),
      } };
  });
}

function stormModes(system: Json, blizzard: boolean) {
  damageModes(system, [
    { label: blizzard ? 'Метель' : 'Кислотный дождь', type: blizzard ? 'cold' : 'acid', formula: '4d8', save: null },
    { label: 'Град', type: 'bludgeoning', formula: '4d10', save: 'fortitude' },
    { label: 'Молнии', type: 'electricity', formula: '7d6', save: 'reflex', target: 'до 10 существ' },
  ]);
}

function heightenedEmanation(system: Json, rank: number) {
  const levels = system.heightening?.levels ?? {};
  levels[rank] = { ...levels[rank], area: { type: 'emanation', value: 10 } };
  system.heightening = { type: 'fixed', levels };
}

/** По служебному имени заклинания (system.slug). */
export const SPELL_FIXES: Record<string, { note: string; apply: (system: Json) => void }> = {
  'gluttonous-growth': { note: 'шаг усиления: в данных +2, в тексте (+1) — +2d6 за каждый ранг', apply: interval(1) },
  'breath-of-life': { note: 'шаг усиления: в данных +1, в тексте (+2) — +1d8 за каждые 2 ранга', apply: interval(2) },
  'wall-of-ice': { note: 'шаг усиления: в данных +1, в тексте (+2) — +1d6 холода за каждые 2 ранга', apply: interval(2) },
  'lock-item': { note: 'шаг усиления: в данных +1, в тексте (+2) (на числа не влияло: урона нет)', apply: interval(2) },
  'bound-in-death': { note: 'шаг усиления: в данных +1, в тексте (+2) (на числа не влияло: урона в данных нет)', apply: interval(2) },
  'control-currents': { note: 'ранг усиления: в данных 2, в тексте (4-й) — линия 60 футов только с 4 ранга', apply: moveLevels({ 2: 4 }) },
  'falsify-heat': { note: 'ранг усиления: в данных 3, в тексте (4-й) — 10 целей только с 4 ранга', apply: moveLevels({ 3: 4 }) },
  hallucination: { note: 'ранг усиления: в данных 7, в тексте (8-й) — «любое число целей» с 8 ранга', apply: moveLevels({ 7: 8 }) },
  'theatrical-throwdown': { note: 'урон растёт по тексту (+1: +1d6), в данных усиления не было', apply: interval(1, { A3Xdjdy3lS6HbiI4: '1d6' }) },
  'tacky-pine-sap': { note: 'продолжительный огонь растёт по тексту (+2: +1d6), в данных усиления не было', apply: interval(2, { waYauhar1lCdi1wW: '1d6' }) },
  'lost-things-returned': { note: 'урон растёт по тексту (+1: +1d10), в данных усиления не было', apply: interval(1, { wKmfIC175z2fjNmk: '1d10' }) },

  // --- Исправления заклинаний с переменным числом действий и несколькими целями (v0.3.3) ---
  'disorienting-flash': {
    note: 'вариант на 3 действия по тексту наносит 2d10 звука (в оверлее не хватало формулы 2d10)',
    apply: (system) => {
      const ov = system['overlays']?.['zPZat0YAhJngeufr'];
      if (ov?.system?.damage?.['SOCu7FSBr6u7ONAC']) {
        ov.system.damage['SOCu7FSBr6u7ONAC'].formula = '2d10';
      }
    },
  },
  'banishing-touch': {
    note: '2 и 3 действия по тексту наносят 2d6 дробящего (+1d6 на 4-м, +2d6 на 6-м, +3d6 на 8-м), в данных не было оверлеев',
    apply: (system) => {
      const dmg = (formula: string) => ({
        wn2U6jvbMUgcTC2a: { applyMod: false, category: null, formula, kinds: ['damage'], materials: [], type: 'bludgeoning' },
      });
      // Переводим фиксированное усиление в интервальное (+1d6 каждые 2 ранга: 4-й, 6-й, 8-й),
      // чтобы loadVariant не перезаписывал урон 2- и 3-действенного вариантов базовым 2d6 на 4-м ранге.
      system['heightening'] = {
        type: 'interval',
        interval: 2,
        damage: { wn2U6jvbMUgcTC2a: '1d6' },
      };
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeBt1: { overlayType: 'override', sort: 1, system: { time: { value: '1' } } },
        lodgeBt2: { overlayType: 'override', sort: 2, system: { time: { value: '2' }, damage: dmg('2d6') } },
        lodgeBt3: { overlayType: 'override', sort: 3, system: { time: { value: '3' }, damage: dmg('2d6') } },
      };
    },
  },
  'soul-cutter': {
    note: 'тип урона по тексту — духовный (spirit), а в данных стоял дробящий (bludgeoning)',
    apply: (system) => {
      for (const ov of Object.values((system['overlays'] ?? {}) as Json)) {
        for (const d of Object.values(((ov as Json)?.['system']?.['damage'] ?? {}) as Json)) {
          if (d && typeof d === 'object' && (d as Json)['type'] === 'bludgeoning') (d as Json)['type'] = 'spirit';
        }
      }
    },
  },
  'rip-the-spirit': {
    note: '3 действия по тексту — эманация 30 фт (в оверлее стоял конфликт areaType: emanation и type: burst)',
    apply: (system) => {
      const ov = system['overlays']?.['7dx7zf6stp6umc4r'];
      if (ov?.system) {
        ov.system.area = { type: 'emanation', value: 30 };
      }
    },
  },
  'elemental-annihilation-wave': {
    note: 'усиление (+2) по тексту увеличивает дробящий урон на +3d6 и огненный на +1d6 (в данных было +1d6 и +1d6)',
    apply: (system) => {
      if (system['heightening']?.damage) {
        system['heightening'].damage['1'] = '3d6';
      }
    },
  },
  'horizon-thunder-sphere': {
    note: 'взрыв 2-раундовой версии по тексту наносит 2d6 × ранг электричества в эманации 10 фт вокруг цели',
    apply: (system) => {
      const ov2r = system['overlays']?.['px43dahs3eb2rukw'];
      if (ov2r?.system) {
        ov2r.name = 'Horizon Thunder Sphere (2 Rounds)';
        ov2r.system.area = { type: 'emanation', value: 10 };
        ov2r.system.damage = {
          ...(ov2r.system.damage ?? {}),
          '0': { ...(ov2r.system.damage?.['0'] ?? {}), formula: '2d6', type: 'electricity', category: null },
        };
      }
    },
  },
  'flurry-of-claws': {
    note: 'по тексту к 1d8 рубящего добавляется +1d4 урона традиции дракона (сила/дух/ментал/огонь) с усилением +1d4 за ранг',
    apply: (system) => {
      const mk = (sort: number, label: string, extraType: string) => ({
        name: `Flurry of Claws (${label})`,
        overlayType: 'override',
        sort,
        system: {
          damage: {
            lodgeFocExtra: { applyMod: false, category: null, formula: '1d4', kinds: ['damage'], materials: [], type: extraType },
          },
          heightening: {
            type: 'interval',
            interval: 1,
            damage: { JC32rvRkPjO4AK13: '1d8', lodgeFocExtra: '1d4' },
          },
        },
      });
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeFocForce: mk(1, 'Force', 'force'),
        lodgeFocSpirit: mk(2, 'Spirit', 'spirit'),
        lodgeFocMental: mk(3, 'Mental', 'mental'),
        lodgeFocFire: mk(4, 'Fire', 'fire'),
      };
    },
  },
  'spiritual-torrent': {
    note: 'в данных был только оверлей на 3 действия (с устаревшим areaType), из-за чего терялся базовый вариант на 2 действия',
    apply: (system) => {
      system['time'] = { ...(system['time'] ?? {}), value: '2 or 3' };
      const ovs = (system['overlays'] ?? {}) as Json;
      if (ovs['YK6X9Uqj3TmG199H']?.system) {
        ovs['YK6X9Uqj3TmG199H'].system.area = { type: 'cone', value: 60 };
        ovs['YK6X9Uqj3TmG199H'].system.time = { value: '3' };
        ovs['YK6X9Uqj3TmG199H'].sort = 2;
      }
      ovs['lodgeSt2'] = {
        overlayType: 'override',
        sort: 1,
        system: { time: { value: '2' }, area: { type: 'line', value: 60 } },
      };
      system['overlays'] = ovs;
    },
  },
  'howling-blizzard': {
    note: 'вариант на 2 действия в данных не имел поля времени и подписывался «Вариант» вместо «2 действ.»',
    apply: (system) => {
      system['time'] = { ...(system['time'] ?? {}), value: '2 or 3' };
      const ov2 = system['overlays']?.['ZxbNsu1w4bhR2fCe'];
      if (ov2) {
        ov2.system = { ...(ov2.system ?? {}), time: { value: '2' } };
      }
    },
  },
  'concordant-choir': {
    note: 'вариант на 1 действие по тексту бьёт 1 врага (в оверлее поле цели было пустым)',
    apply: (system) => {
      const ov1 = system['overlays']?.['q1iyd84b6hrjht55'];
      if (ov1?.system) {
        ov1.system.target = { value: '1 enemy' };
      }
    },
  },
  'swamp-of-sloth': {
    note: 'в оверлеях на 2 и 3 действия стояло устаревшее areaType без type, и не хватало роста радиуса +5 фт при усилении (+2)',
    apply: (system) => {
      if (system['heightening']) system['heightening'].area = 5;
      const ovs = (system['overlays'] ?? {}) as Json;
      if (ovs['lq4yc6ojcujar4xa']?.system) ovs['lq4yc6ojcujar4xa'].system.area = { type: 'burst', value: 5 };
      if (ovs['pf2bpfyrg68sglcv']?.system) ovs['pf2bpfyrg68sglcv'].system.area = { type: 'burst', value: 10 };
      if (ovs['jnp3ni6b93pdifaq']?.system) ovs['jnp3ni6b93pdifaq'].system.area = { type: 'burst', value: 15 };
    },
  },
  'kinetic-ram': {
    note: 'в оверлее на 3 действия стояло устаревшее areaType без type и строковое значение радиуса',
    apply: (system) => {
      const ov3 = system['overlays']?.['juu7b3p8ujr36quq'];
      if (ov3?.system) ov3.system.area = { type: 'emanation', value: 5 };
    },
  },
  'weapon-tide': {
    note: '2 и 3 действия были слиты в один безымянный вариант без разделения',
    apply: (system) => {
      const ovs = (system['overlays'] ?? {}) as Json;
      if (ovs['VoV96E9fPfQ0D4lH']) {
        ovs['VoV96E9fPfQ0D4lH'].sort = 1;
        ovs['VoV96E9fPfQ0D4lH'].system = { ...(ovs['VoV96E9fPfQ0D4lH'].system ?? {}), time: { value: '2' } };
      }
      ovs['lodgeWt3'] = {
        overlayType: 'override',
        sort: 2,
        system: { time: { value: '3' }, area: { type: 'cone', value: 30 } },
      };
      if (ovs['6jVKJANQ1g7iepR4']?.system) {
        ovs['6jVKJANQ1g7iepR4'].sort = 3;
        ovs['6jVKJANQ1g7iepR4'].system.time = { value: '2 rounds' };
      }
      system['overlays'] = ovs;
    },
  },
  'vampiric-revelry': {
    note: '2 и 3 действия были слиты в один безымянный вариант без разделения',
    apply: (system) => {
      const ovs = (system['overlays'] ?? {}) as Json;
      if (ovs['D4A0QHmiraUtEk9f']?.system) {
        ovs['D4A0QHmiraUtEk9f'].sort = 1;
        ovs['D4A0QHmiraUtEk9f'].system.time = { value: '2' };
      }
      ovs['lodgeVr3'] = {
        overlayType: 'override',
        sort: 2,
        system: { time: { value: '3' }, area: { type: 'emanation', value: 20 } },
      };
      if (ovs['P5hsyjk7PagEdbBL']?.system) {
        ovs['P5hsyjk7PagEdbBL'].sort = 3;
        ovs['P5hsyjk7PagEdbBL'].system.time = { value: '2 rounds' };
      }
      system['overlays'] = ovs;
    },
  },
  mutilate: {
    note: '3 действия по тексту — всплеск 5 фт (без лимита в 1 цель), в данных не было оверлеев',
    apply: (system) => {
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeMut2: { overlayType: 'override', sort: 1, system: { time: { value: '2' }, target: { value: '1 creature in line of sight' } } },
        lodgeMut3: { overlayType: 'override', sort: 2, system: { time: { value: '3' }, area: { type: 'burst', value: 5 }, target: { value: '' } } },
      };
    },
  },
  'ibexs-harvest': {
    note: '1 и 2 действия дают временные ОЗ без урона и спасброска; урон 2d8 ментала и спасбросок Воли — только на 3 действия',
    apply: (system) => {
      const existingDmg =
        Object.keys(system['damage'] ?? {}).length > 0
          ? system['damage']
          : system['overlays']?.['lodgeIh3']?.system?.damage;
      const dmg = existingDmg ?? {
        '9lBbiFhEGXB6Gu6a': { applyMod: false, category: null, formula: '2d8', kinds: ['damage'], materials: [], type: 'mental' },
      };
      const heighten =
        (Object.keys(system['heightening']?.damage ?? {}).length > 0
          ? system['heightening']
          : system['overlays']?.['lodgeIh3']?.system?.heightening) ?? {
          area: 0,
          damage: { '9lBbiFhEGXB6Gu6a': '1d8' },
          interval: 1,
          type: 'interval',
        };
      system['damage'] = {};
      system['area'] = null;
      system['defense'] = null;
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeIh1: { overlayType: 'override', sort: 1, system: { time: { value: '1' }, target: { value: '1 willing creature' }, defense: null } },
        lodgeIh2: { overlayType: 'override', sort: 2, system: { time: { value: '2' }, target: { value: '2 willing creatures' }, defense: null } },
        lodgeIh3: {
          overlayType: 'override',
          sort: 3,
          system: {
            time: { value: '3' },
            target: { value: '1 creature' },
            area: { type: 'emanation', value: 10 },
            defense: { save: { basic: true, statistic: 'will' } },
            damage: dmg,
            heightening: heighten,
          },
        },
      };
    },
  },
  earthworks: {
    note: 'по тексту 1/2/3 действия дают всплеск 5/10/15 фт (в данных не было вариантов области)',
    apply: (system) => {
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeEw1: { overlayType: 'override', sort: 1, system: { time: { value: '1' }, area: { type: 'burst', value: 5 } } },
        lodgeEw2: { overlayType: 'override', sort: 2, system: { time: { value: '2' }, area: { type: 'burst', value: 10 } } },
        lodgeEw3: { overlayType: 'override', sort: 3, system: { time: { value: '3' }, area: { type: 'burst', value: 15 } } },
      };
    },
  },
  'spirit-ward': {
    note: 'по тексту 3 действия создают эманацию 30 фт на всех союзников (в данных не было вариантов)',
    apply: (system) => {
      system['overlays'] = {
        ...(system['overlays'] ?? {}),
        lodgeSw1: { overlayType: 'override', sort: 1, system: { time: { value: '1' }, range: { value: 'touch' }, target: { value: '1 creature' } } },
        lodgeSw2: { overlayType: 'override', sort: 2, system: { time: { value: '2' }, range: { value: '30 feet' }, target: { value: '1 creature' } } },
        lodgeSw3: { overlayType: 'override', sort: 3, system: { time: { value: '3' }, range: { value: '' }, area: { type: 'emanation', value: 30 }, target: { value: 'all allies' } } },
      };
    },
  },
  'chthonian-wrath': {
    note: 'усиление в оверлеях содержало только второй тип урона; добавляем оба компонента (+1d6 каждого типа за ранг)',
    apply: (system) => {
      for (const ov of Object.values((system['overlays'] ?? {}) as Json)) {
        const h = (ov as Json)?.['system']?.['heightening'];
        if (h?.damage && !h.damage['0']) {
          h.damage['0'] = '1d6';
        }
      }
    },
  },

  // --- Единый аудит всех 1 863 заклинаний (v0.5.4): усиления, спасброски, области и урон по книге PF2e Remaster ---
  'blazing-blade': {
    note: 'в данных на 4/6/8 рангах стояла прибавка 1d6, а по тексту — полный урон 2d6 / 3d6 / 4d6',
    apply: (system) => {
      const dmg = (system['damage'] ?? {}) as Json;
      const fireId = Object.keys(dmg).find((k) => dmg[k]?.type === 'fire') ?? '0';
      system['heightening'] = {
        type: 'fixed',
        levels: {
          4: { damage: { [fireId]: { formula: '2d6' } } },
          6: { damage: { [fireId]: { formula: '3d6' } } },
          8: { damage: { [fireId]: { formula: '4d6' } } },
        },
      };
    },
  },
  'teeth-to-terror': {
    note: 'в данных фиксированные уровни 4/6/8/10, а по тексту (+2): +2d4 ментального и +1d4 продолжительного ментального каждые 2 ранга',
    apply: interval(2, { lhtty9ufzih9gfue: '2d4', pxacolqtc1zeoqw3: '1d4' }),
  },
  dehydrate: {
    note: 'Первый спасбросок простой. Ослабление относится к повторному спасброску.',
    apply: (s) => { s.defense = { save: { basic: true, statistic: 'fortitude' } }; },
  },
  'shadow-blast': {
    note: 'добавляем базовый спасбросок Рефлекса (в тексте Рефлекс или Воля на выбор цели), область (конус 30 фт) и базовый урон (@item.rank+1)d8',
    apply: (system) => {
      system['defense'] = { save: { basic: true, statistic: 'reflex' } };
      system['area'] = { type: 'cone', value: 30 };
      const types = { acid: 'Кислота', bludgeoning: 'Дробящий', cold: 'Холод', electricity: 'Электричество',
        fire: 'Огонь', force: 'Сила', piercing: 'Колющий', slashing: 'Рубящий', sonic: 'Звук', spirit: 'Дух' };
      const shapes = [{ type: 'cone', value: 30, label: 'конус' }, { type: 'burst', value: 15, label: 'всплеск' },
        { type: 'line', value: 50, label: 'линия' }];
      damageModes(system, shapes.flatMap(({ type: shape, value, label }) => Object.entries(types).map(([type, name]) =>
        ({ label: name + ' · ' + label + ' ' + value + ' фт', formula: '6d8', type, area: { type: shape, value } }))), '1d8');
    },
  },
  'flammable-fumes': {
    note: 'добавляем простой спасбросок Рефлекса от взрыва паров (взрыв 20 фт)',
    apply: (system) => {
      system['defense'] = { save: { basic: true, statistic: 'reflex' } };
    },
  },
  'chromatic-armor': {
    note: 'добавляем спасбросок Воли для атакующих рядом с целью',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'will' } };
    },
  },
  'cloak-of-colors': {
    note: 'добавляем спасбросок Воли для атакующих цель в ближнем бою',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'will' } };
    },
  },
  'contagious-idea': {
    note: 'добавляем спасбросок Воли для пугающей мысли',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'will' } };
    },
  },
  'ocular-overload': {
    note: 'добавляем спасбросок Стойкости (вспышки света ослепляют атакующего)',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'fortitude' } };
    },
  },
  'overwhelming-memory': {
    note: 'добавляем спасбросок Воли цели',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'will' } };
    },
  },
  'pernicious-poltergeist': {
    note: 'добавляем простой спасбросок Стойкости для проявления полтергейста',
    apply: (system) => {
      system['defense'] = { save: { basic: true, statistic: 'fortitude' } };
    },
  },
  'mad-monkeys': {
    note: 'добавляем спасбросок Стойкости (шалости духов обезьян)',
    apply: (system) => {
      system['defense'] = { save: { basic: false, statistic: 'fortitude' } };
    },
  },
  'reflective-scales': {
    note: 'добавляем эманацию 20 фт и простой спасбросок Рефлекса для финального всплеска чешуи',
    apply: (system) => {
      system['area'] = { type: 'emanation', value: 20 };
      system['defense'] = { save: { basic: true, statistic: 'reflex' } };
    },
  },
  'transmute-rock-and-mud': {
    note: 'добавляем простой спасбросок Рефлекса и урон падения камня 8d6 дробящего',
    apply: (system) => {
      system['defense'] = { save: { basic: true, statistic: 'reflex' } };
      system['damage'] = {
        lodgeTrm0: { applyMod: false, category: null, formula: '8d6', kinds: ['damage'], materials: [], type: 'bludgeoning' },
      };
    },
  },
  upheaval: {
    note: 'добавляем простой спасбросок Рефлекса и урон 11d6 дробящего',
    apply: (system) => {
      system['defense'] = { save: { basic: true, statistic: 'reflex' } };
      system['damage'] = {
        lodgeUph0: { applyMod: false, category: null, formula: '11d6', kinds: ['damage'], materials: [], type: 'bludgeoning' },
      };
    },
  },
  // Пропущенные области у не-incarnate заклинаний (из сплошного аудита v0.5.4)
  'behold-the-weave': { note: 'эманация 30 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 30 }; } },
  blister: { note: 'конус 15 фт при лопании волдыря', apply: (s) => { s['area'] = { type: 'cone', value: 15 }; } },
  'blossoming-gore': { note: 'всплеск 20 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 20 }; } },
  'cinder-swarm': { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  'cloak-of-shadow': { note: 'эманация 20 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 20 }; } },
  'corrosive-muck': { note: 'всплеск 10 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 10 }; } },
  'dance-of-darkness': { note: 'всплеск 10 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 10 }; } },
  'deitys-strike': { note: 'линия 30 фт (10 фт шириной) из описания', apply: (s) => { s['area'] = { type: 'line', value: 30 }; } },
  'dive-and-breach': { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  'eat-fire': { note: 'всплеск 5 фт дымового облака', apply: (s) => { s['area'] = { type: 'burst', value: 5 }; } },
  'fallen-soldiers-lament': { note: 'эманация 30 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 30 }; } },
  'falling-stars': { note: 'всплеск 10 фт каждого метеорита', apply: (s) => { s['area'] = { type: 'burst', value: 10 }; } },
  'fateful-condemnation': {
    note: 'эманация 10 фт из описания и убираем пустой объект heightening (усиления в тексте нет)',
    apply: (s) => {
      s['area'] = { type: 'emanation', value: 10 };
      s['heightening'] = null;
    },
  },
  'fire-seeds': { note: 'всплеск 5 фт каждого жёлудя', apply: (s) => { s['area'] = { type: 'burst', value: 5 }; } },
  'flames-of-ego': { note: 'эманация 20 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 20 }; } },
  'flesh-tsunami': { note: 'конус 60 фт из описания', apply: (s) => { s['area'] = { type: 'cone', value: 60 }; } },
  'foul-miasma': { note: 'эманация 15 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 15 }; } },
  'instant-minefield': { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  'living-graveyard': { note: 'эманация 10 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 10 }; } },
  'localized-quake': { note: 'эманация 15 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 15 }; } },
  'mantle-of-the-unwavering-heart': { note: 'эманация 15 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 15 }; } },
  'mist-sight': { note: 'эманация 10 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 10 }; } },
  'misty-memory': { note: 'всплеск 30 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 30 }; } },
  'one-with-the-land': { note: 'всплеск 20 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 20 }; } },
  'palm-held-sun': { note: 'эманация 30 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 30 }; } },
  'pollen-pods': { note: 'эманация 15 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 15 }; } },
  'prismatic-sphere': { note: 'всплеск 10 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 10 }; } },
  protection: { note: 'Эманация на 3-м ранге', apply: (s) => heightenedEmanation(s, 3) },
  'proximal-shift': { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  'shadow-illusion': {
    note: 'Объект во всплеске 20 фт или удар иллюзии существа 3d8, +1d8 каждые два ранга',
    apply: (s) => {
      s.area = { type: 'burst', value: 20 };
      s.damage['0'].formula = '3d8';
      s.heightening = { type: 'interval', interval: 2, damage: { '0': '1d8' }, area: 10 };
    },
  },
  'shining-starlight-attack': { note: 'линия 30 фт из описания', apply: (s) => { s['area'] = { type: 'line', value: 30 }; } },
  'sign-of-conviction': { note: 'всплеск 20 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 20 }; } },
  silence: { note: 'Эманация на 4-м ранге', apply: (s) => heightenedEmanation(s, 4) },
  sparkleskin: { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  tanglecurse: { note: 'эманация 5 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 5 }; } },
  'tempest-cloak': { note: 'всплеск 5 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 5 }; } },
  'tree-of-life-and-death': { note: 'эманация 10 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 10 }; } },
  'tree-of-seasons': { note: 'всплеск 5 фт из описания', apply: (s) => { s['area'] = { type: 'burst', value: 5 }; } },
  'vital-luminance': { note: 'эманация 30 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 30 }; } },
  'vital-seed': { note: 'эманация 15 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 15 }; } },
  'ymeris-mark': { note: 'эманация 10 фт из описания', apply: (s) => { s['area'] = { type: 'emanation', value: 10 }; } },
  // Пропущенный структурированный урон / лечение у боевых заклинаний (из сплошного аудита v0.5.4)
  'divinity-leech': {
    note: '6d6 — последующее лечение заклинателя, а не мгновенный урон духом',
    apply: (s) => { delete s.damage?.lodgeDl0; },
  },
  'song-of-the-fallen': {
    note: 'урон 5d6 жизненностью по нежити из текста',
    apply: (s) => {
      s['damage'] = { lodgeSotf0: { applyMod: false, category: null, formula: '5d6', kinds: ['damage'], materials: [], type: 'vitality' } };
    },
  },
  'stars-of-another-sky': {
    note: 'урон 5d10 менталом из текста',
    apply: (s) => {
      s['damage'] = { lodgeSoas0: { applyMod: false, category: null, formula: '5d10', kinds: ['damage'], materials: [], type: 'mental' } };
    },
  },
  'weaponize-secret': {
    note: 'урон 7d6 менталом из текста',
    apply: (s) => {
      s['damage'] = { lodgeWs0: { applyMod: false, category: null, formula: '7d6', kinds: ['damage'], materials: [], type: 'mental' } };
      s['heightening'] = { type: 'interval', interval: 1, damage: { lodgeWs0: '2d6' } };
    },
  },
  'tear-the-veil': {
    note: 'урон 5d12 пустотой из текста',
    apply: (s) => {
      s['damage'] = { lodgeTtv0: { applyMod: false, category: null, formula: '5d12', kinds: ['damage'], materials: [], type: 'void' } };
    },
  },
  enervation: {
    note: 'продолжительный урон 2d8 пустотой (база 4 ранг, +1d8 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeEn0: { applyMod: false, category: 'persistent', formula: '2d8', kinds: ['damage'], materials: [], type: 'void' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeEn0: '1d8' } };
    },
  },
  'whispers-of-the-void': {
    note: 'продолжительный урон 2d8 пустотой (база 4 ранг, +1d8 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeWov0: { applyMod: false, category: 'persistent', formula: '2d8', kinds: ['damage'], materials: [], type: 'void' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeWov0: '1d8' } };
    },
  },
  'curse-of-death': {
    note: 'урон 4d6 пустотой из текста (+1d6 за ранг начиная с 6)',
    apply: (s) => {
      s['damage'] = { lodgeCod0: { applyMod: false, category: null, formula: '4d6', kinds: ['damage'], materials: [], type: 'void' } };
      s['heightening'] = { type: 'interval', interval: 1, damage: { lodgeCod0: '1d6' } };
    },
  },
  'bloodspray-curse': {
    note: 'колющий урон 2d6 из текста (база 4 ранг, +1d6 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeBsc0: { applyMod: false, category: null, formula: '2d6', kinds: ['damage'], materials: [], type: 'piercing' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeBsc0: '1d6' } };
    },
  },
  spellwrack: {
    note: 'продолжительный урон 2d12 силой из текста',
    apply: (s) => {
      s['damage'] = { lodgeSwr0: { applyMod: false, category: 'persistent', formula: '2d12', kinds: ['damage'], materials: [], type: 'force' } };
    },
  },
  undertaker: {
    note: 'урон 40 пустотой при провале/крите из текста (убираем пустое heightening)',
    apply: (s) => {
      s['damage'] = { lodgeUt0: { applyMod: false, category: null, formula: '40', kinds: ['damage'], materials: [], type: 'void' } };
      s['heightening'] = null;
    },
  },
  'unbreaking-wave-containment': {
    note: 'убираем пустой объект heightening (усиления в тексте нет)',
    apply: (s) => { s['heightening'] = null; },
  },
  'entropic-wheel': {
    note: 'убираем пустой объект heightening (усиления в тексте нет)',
    apply: (s) => { s['heightening'] = null; },
  },
  'focusing-hum': {
    note: 'убираем пустой объект heightening (усиления в тексте нет)',
    apply: (s) => { s['heightening'] = null; },
  },
  'vital-beacon': {
    note: 'Четыре последовательных обращения к маяку. От d10 до d4, число костей равно рангу.',
    apply: (s) => {
      damageModes(s, [10, 8, 6, 4].map((faces, index) => ({
        label: 'Лечение №' + (index + 1), type: 'vitality', healing: true,
        formula: '4d' + faces, step: '1d' + faces, target: '1 существо',
      })), '1d10');
    },
  },
  'unbreaking-wave-barrier': {
    note: 'урон 2d6 дробящего из текста',
    apply: (s) => {
      s['damage'] = { lodgeUwb0: { applyMod: false, category: null, formula: '2d6', kinds: ['damage'], materials: [], type: 'bludgeoning' } };
    },
  },
  undertow: {
    note: 'урон 2d6 дробящего из текста',
    apply: (s) => {
      s['damage'] = { lodgeUtw0: { applyMod: false, category: null, formula: '2d6', kinds: ['damage'], materials: [], type: 'bludgeoning' } };
    },
  },
  'unseasonable-squall': {
    note: 'урон 2d6 дробящего из текста',
    apply: (s) => {
      s['damage'] = { lodgeUsq0: { applyMod: false, category: null, formula: '2d6', kinds: ['damage'], materials: [], type: 'bludgeoning' } };
    },
  },
  'unsettling-perspective': {
    note: 'урон 2d10 менталом из текста (+1d10 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeUp0: { applyMod: false, category: null, formula: '2d10', kinds: ['damage'], materials: [], type: 'mental' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeUp0: '1d10' } };
    },
  },
  'ravening-maw': {
    note: 'урон 5d4 менталом из текста (+1d4 за каждый ранг)',
    apply: (s) => {
      s['damage'] = { lodgeRm0: { applyMod: false, category: null, formula: '5d4', kinds: ['damage'], materials: [], type: 'mental' } };
      s['heightening'] = { type: 'interval', interval: 1, damage: { lodgeRm0: '1d4' } };
    },
  },
  reblooded: {
    note: 'урон 1d6 продолжительной кислотой из текста',
    apply: (s) => {
      s['damage'] = { lodgeRb0: { applyMod: false, category: 'persistent', formula: '1d6', kinds: ['damage'], materials: [], type: 'acid' } };
    },
  },
  'rusting-grasp': {
    note: 'Металлическое существо или опасность. Усиливается начальный урон, ржавчина при провале остаётся 2d6.',
    apply: (s) => {
      s.damage = { lodgeRg0: { applyMod: false, category: null, formula: '8d6', kinds: ['damage'], materials: [], type: 'untyped' } };
      s.heightening = { type: 'interval', interval: 1, damage: { lodgeRg0: '2d6' } };
    },
  },
  'scroungers-glee': {
    note: 'лечение 1d4 (база 1 ранг, +1d4 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeSg0: { applyMod: false, category: null, formula: '1d4', kinds: ['healing'], materials: [], type: 'vitality' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeSg0: '1d4' } };
    },
  },
  'radiant-heart-of-devotion': {
    note: 'урон 1d6 духом из текста (+1d6 каждые 2 ранга)',
    apply: (s) => {
      s['damage'] = { lodgeRhod0: { applyMod: false, category: null, formula: '1d6', kinds: ['damage'], materials: [], type: 'spirit' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeRhod0: '1d6' } };
    },
  },
  'belittling-boast': {
    note: 'заменяем битую ссылку на макрос Demoralize: Intimidation на обычный текст Intimidation',
    apply: (s) => {
      const val = s['description']?.value;
      if (typeof val === 'string' && val.includes('Compendium.pf2e.action-macros.Macro.Demoralize')) {
        s['description'].value = val.replace(
          /@UUID\[Compendium\.pf2e\.action-macros\.Macro\.Demoralize:[^\]]*\]\{([^}]*)\}/g,
          '$1',
        );
      }
    },
  },
  'blood-infusion': {
    note: 'продолжительное кровотечение (@item.rank) из текста',
    apply: (s) => {
      s['damage'] = { lodgeBi0: { applyMod: false, category: 'persistent', formula: '1', kinds: ['damage'], materials: [], type: 'bleed' } };
      s['heightening'] = { type: 'interval', interval: 1, damage: { lodgeBi0: '1' } };
    },
  },
  'unblinking-flame-aura': {
    note: 'лечение 15 ОЗ (3 × ранг 5)',
    apply: (s) => {
      s['damage'] = { lodgeUfa0: { applyMod: false, category: null, formula: '15', kinds: ['healing'], materials: [], type: 'vitality' } };
      s['heightening'] = { type: 'interval', interval: 1, damage: { lodgeUfa0: '3' } };
    },
  },
  'comet-charge': {
    note: 'Шесть стихий, отдельный урон ржавчины по металлу и продолжительная кислота',
    apply: (s) => damageModes(s, [
      { label: 'Кислота', formula: '6d6', type: 'acid', persistent: '4d6', traits: ['acid','earth'] },
      { label: 'Огонь', formula: '14d6', type: 'fire', traits: ['fire'] },
      { label: 'Лёд', formula: '12d6', type: 'cold', traits: ['cold','water'] },
      { label: 'Молния', formula: '6d12', type: 'electricity', traits: ['air','electricity'] },
      { label: 'Ржавчина', formula: '10d8', type: 'slashing', traits: ['metal'] },
      { label: 'Ржавчина по металлу', formula: '10d10', type: 'slashing', traits: ['metal'] },
      { label: 'Щепки', formula: '10d6', type: 'piercing', traits: ['wood'] },
    ]),
  },
  'control-sand': {
    note: 'Два варианта с уроном по Рефлексу. Песчаный щит и ослепление в области описаны в карточке.',
    apply: (s) => {
      s.area = null;
      s.defense = { save: { basic: true, statistic: 'reflex' } };
      damageModes(s, [
        { label: 'Струя песка · 30 фт', formula: '8d6', type: 'slashing', target: '1 существо', range: '30 feet' },
        { label: 'Песчаная буря · 30 фт', formula: '6d4', type: 'slashing', area: { type: 'emanation', value: 30 } },
      ]);
    },
  },
  'storm-of-vengeance': {
    note: 'урон 4d8 кислотой (ливень)',
    apply: (s) => stormModes(s, false),
  },
  'wrathful-storm': {
    note: 'урон 4d8 холодом из текста',
    apply: (s) => stormModes(s, true),
  },
  begone: {
    note: 'урон 5 дробящего за каждые 2 ранга начиная с 3 (база 3 ранг → 5)',
    apply: (s) => {
      s['damage'] = { lodgeBg0: { applyMod: false, category: null, formula: '5', kinds: ['damage'], materials: [], type: 'bludgeoning' } };
      s['heightening'] = { type: 'interval', interval: 2, damage: { lodgeBg0: '5' } };
    },
  },
};

/** Запись библиотеки с исправлениями (меняет и возвращает тот же объект: запись каждый раз читается заново). */
export function fixDocument(doc: Json): Json {
  if (doc['type'] !== 'spell') return doc;
  const system = doc['system'] as Json | undefined;
  const fix = system ? SPELL_FIXES[String(system['slug'] ?? '')] : undefined;
  if (system && fix) fix.apply(system);
  return doc;
}

/** Применяет исправления заклинаний к уже сохранённому персонажу или существу (меняет копию items на месте). */
export function fixActorSpells(actor: Json): Json {
  const items = actor?.['items'];
  if (!Array.isArray(items)) return actor;
  for (const item of items) {
    if (item && typeof item === 'object' && (item as Json)['type'] === 'spell') {
      fixDocument(item as Json);
    }
  }
  return actor;
}
