<script lang="ts">
  import type {
    BuildOption,
    ItemCustomizeInfo,
    ItemCustomizeInput,
    MaterialGrade,
    MaterialGradeOption,
    MaterialOption,
  } from '@lodge/core';
  import { backStack } from './back';
  import type { BuilderApi } from './builder-api';
  import ItemIcon from './ItemIcon.svelte';

  /**
   * Окно «Настроить» для оружия, доспехов и щитов :
   * основные и свойственные руны со свободными ячейками и фильтрами, драгоценный материал с сортом,
   * название вещи, пересчёт уровня/цены и необязательное списание разницы из монет.
   */
  interface Props {
    api: BuilderApi;
    itemId: string;
    info: ItemCustomizeInfo;
    strict: boolean;
    coinsCopper: number;
    hideSpendCoins?: boolean;
    zIndex?: number;
    busy?: boolean;
    oncard?: (uuid: string, name: string) => void;
    onsave: (input: ItemCustomizeInput) => Promise<string | null>;
    onclose: () => void;
  }

  let { api, itemId, info, strict, coinsCopper, hideSpendCoins = false, zIndex = 30, busy = false, oncard, onsave, onclose }: Props = $props();

  type TabId = 'potency' | 'striking' | 'resilient' | 'reinforcing' | 'property' | 'material';

  const RARITY_LABELS: Record<string, string> = { uncommon: 'необычное', rare: 'редкое', unique: 'уникальное' };
  const RARITY_BOXES: [string, string][] = [
    ['common', 'обычное'],
    ['uncommon', 'необычное'],
    ['rare', 'редкое'],
    ['unique', 'уникальное'],
  ];
  const KIND_LABELS: Record<ItemCustomizeInfo['kind'], string> = {
    weapon: 'Оружие',
    armor: 'Доспех',
    shield: 'Щит',
  };

  let loadedFor = '';
  let tab = $state<TabId>('potency');
  let potency = $state(0);
  let striking = $state(0);
  let resilient = $state(0);
  let reinforcing = $state(0);
  let property = $state<string[]>([]);
  let materialType = $state<string | null>(null);
  let materialGrade = $state<MaterialGrade | null>(null);
  let nameDraft = $state('');
  let editName = $state(false);
  let spendCoins = $state(false);

  let options = $state<BuildOption[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let saveError = $state('');

  // Фильтры вкладки «Свойства» : поиск по названию/признакам/описанию, редкость, порядок.
  let search = $state('');
  let rarities = $state<Record<string, boolean>>({ common: true, uncommon: true, rare: true, unique: true });
  let sortBy = $state<'level' | 'name'>('level');
  let onlyCompatible = $state(false);
  let remasterOnly = $state(false);
  let flagsOpen = $state(false);
  let bodyHits = $state<Set<string> | null>(null);
  let bodyFor = '';
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let loadToken = 0;

  let matSearch = $state('');

  $effect(() => {
    return backStack.push(() => onclose());
  });

  $effect(() => {
    const id = itemId;
    if (loadedFor === id) return;
    loadedFor = id;
    tab = info.kind === 'shield' ? 'reinforcing' : 'potency';
    potency = info.potency;
    striking = info.striking;
    resilient = info.resilient;
    reinforcing = info.reinforcing;
    property = [...info.property];
    materialType = info.materialType;
    materialGrade = info.materialGrade;
    nameDraft = info.customName ?? '';
    editName = false;
    spendCoins = false;
    search = '';
    matSearch = '';
    bodyHits = null;
    bodyFor = '';
    flagsOpen = false;
    loadError = '';
    saveError = '';
    loading = true;
    const token = ++loadToken;
    void api
      .options({ what: 'runes', itemId: id })
      .then((list) => {
        if (loadToken !== token) return;
        options = list;
        loading = false;
      })
      .catch((problem) => {
        if (loadToken !== token) return;
        loadError = (problem as Error).message;
        loading = false;
      });
  });

  // Полнотекстовый поиск по описанию рун : совпадения по тексту идут после названий и признаков.
  $effect(() => {
    const text = search.trim();
    const id = itemId;
    if (searchTimer) clearTimeout(searchTimer);
    if (loading || text.length < 3) {
      bodyHits = null;
      bodyFor = '';
      return;
    }
    if (bodyFor === text) return;
    searchTimer = setTimeout(() => {
      const token = loadToken;
      void api
        .options({ what: 'runes', itemId: id, search: text })
        .then((found) => {
          if (loadToken !== token || search.trim() !== text) return;
          bodyFor = text;
          bodyHits = new Set(found.map((option) => option.uuid));
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      if (searchTimer) clearTimeout(searchTimer);
    };
  });

  const normalize = (text: string): string => text.toLowerCase().replace(/ё/g, 'е');

  function coinsText(copper: number): string {
    const total = Math.max(0, Math.round(copper));
    const parts = [
      [Math.floor(total / 100), 'зм'],
      [Math.floor((total % 100) / 10), 'см'],
      [total % 10, 'мм'],
    ] as const;
    return parts
      .filter(([n]) => n > 0)
      .map(([n, unit]) => `${n} ${unit}`)
      .join(' ') || '0 зм';
  }

  function gpText(gp: number): string {
    return coinsText(Math.round(gp * 100));
  }

  const byKind = (kind: string): BuildOption[] => options.filter((opt) => opt.summary['runeKind'] === kind);
  const potencyOptions = $derived(byKind('potency'));
  const strikingOptions = $derived(byKind('striking'));
  const resilientOptions = $derived(byKind('resilient'));
  const reinforcingOptions = $derived(byKind('reinforcing'));
  const propertyOptions = $derived(byKind('property'));

  const propertyByKey = $derived.by(() => {
    const map = new Map<string, BuildOption>();
    for (const opt of propertyOptions) {
      const key = String(opt.summary['runeValue'] ?? '');
      if (key) map.set(key, opt);
    }
    return map;
  });

  const maxSlots = $derived(info.kind === 'shield' ? 0 : potency + (materialType === 'orichalcum' ? 1 : 0));
  const freeSlots = $derived(Math.max(0, maxSlots - property.length));

  const selectedMaterial = $derived<MaterialOption | null>(
    materialType ? (info.materials.find((m) => m.type === materialType) ?? null) : null,
  );
  const selectedGrade = $derived<MaterialGradeOption | null>(
    selectedMaterial && materialGrade ? (selectedMaterial.grades.find((g) => g.grade === materialGrade) ?? null) : null,
  );
  const maxRuneLevel = $derived<number | null>(selectedGrade?.maxRuneLevel ?? null);

  const isArmorMetal = $derived(
    info.kind === 'armor'
      ? materialType
        ? Boolean(selectedMaterial?.isMetal)
        : Boolean(info.armor?.isMetalBase)
      : false,
  );

  /** Проверка совместимости свойственной руны с текущим черновиком (оружие/доспех, конфликты, материал). */
  function propertyUsageReason(opt: BuildOption): string | null {
    const key = String(opt.summary['runeValue'] ?? '');
    const others = new Set(property.filter((r) => r !== key));
    if (key === 'holy') {
      const traits = info.weapon?.traits ?? [];
      if (others.has('unholy') || traits.includes('unholy')) return 'Нельзя сочетать с руной или признаком «нечестивое»';
      return null;
    }
    if (key === 'unholy') {
      const traits = info.weapon?.traits ?? [];
      if (others.has('holy') || traits.includes('holy')) return 'Нельзя сочетать с руной или признаком «святое»';
      return null;
    }
    if (key === 'anarchic' && others.has('axiomatic')) return 'Нельзя сочетать с аксиоматической руной';
    if (key === 'axiomatic' && others.has('anarchic')) return 'Нельзя сочетать с анархической руной';

    const usage = typeof opt.summary['usage'] === 'string' ? opt.summary['usage'] : null;
    if (!usage) return null;

    if (info.kind === 'weapon' && info.weapon) {
      const w = info.weapon;
      switch (usage) {
        case 'etched-onto-a-weapon':
          return null;
        case 'etched-onto-melee-weapon':
          return w.isMelee ? null : 'Только на оружии ближнего боя';
        case 'etched-onto-thrown-weapon':
          return w.isThrown ? null : 'Только на метательном оружии';
        case 'etched-onto-bludgeoning-weapon':
          return w.damageTypes.includes('bludgeoning') ? null : 'Только на дробящем оружии';
        case 'etched-onto-piercing-or-slashing-weapon':
          return w.damageTypes.includes('piercing') || w.damageTypes.includes('slashing') ? null : 'Только на колющем или рубящем оружии';
        case 'etched-onto-piercing-or-slashing-melee-weapon':
          if (!w.isMelee) return 'Только на оружии ближнего боя (колющем или рубящем)';
          return w.damageTypes.includes('piercing') || w.damageTypes.includes('slashing') ? null : 'Только на колющем или рубящем оружии ближнего боя';
        case 'etched-onto-slashing-melee-weapon':
          if (!w.isMelee) return 'Только на рубящем оружии ближнего боя';
          return w.damageTypes.includes('slashing') ? null : 'Только на рубящем оружии ближнего боя';
        case 'etched-onto-clan-dagger':
          return w.isClanDagger ? null : 'Только на клановом кинжале';
        case 'etched-onto-melee-weapon-monk':
          return w.isMelee && w.isMonk ? null : 'Только на оружии ближнего боя с признаком «монах»';
        default:
          return null;
      }
    }

    if (info.kind === 'armor' && info.armor) {
      const category = info.armor.category;
      switch (usage) {
        case 'etched-onto-armor':
          return null;
        case 'etched-onto-light-armor':
          return category === 'light' ? null : 'Только на лёгком доспехе';
        case 'etched-onto-heavy-armor':
          return category === 'heavy' ? null : 'Только на тяжёлом доспехе';
        case 'etched-onto-med-heavy-armor':
          return category === 'medium' || category === 'heavy' ? null : 'Только на среднем или тяжёлом доспехе';
        case 'etched-onto-metal-armor':
          return isArmorMetal ? null : 'Только на металлическом доспехе';
        case 'etched-onto-medium-heavy-metal-armor':
          return (category === 'medium' || category === 'heavy') && isArmorMetal ? null : 'Только на среднем или тяжёлом металлическом доспехе';
        case 'etched-onto-lm-nonmetal-armor':
          return (category === 'light' || category === 'medium') && !isArmorMetal ? null : 'Только на лёгком или среднем неметаллическом доспехе';
        default:
          return null;
      }
    }

    return null;
  }

  function levelLimitReason(runeLevel: number | null): string | null {
    if (maxRuneLevel === null || !selectedGrade || runeLevel === null) return null;
    if (runeLevel > maxRuneLevel) {
      return `Сорт «${selectedGrade.label.toLowerCase()}» держит руны не выше ${maxRuneLevel} ур.`;
    }
    return null;
  }

  function propertyOptionReason(opt: BuildOption): string | null {
    const key = String(opt.summary['runeValue'] ?? '');
    if (info.isSpecific) {
      const baseProps = info.specificRunes?.property ?? [];
      if (!baseProps.includes(key)) return 'Особый предмет: по правилам свойственные руны не добавляются';
    }
    return propertyUsageReason(opt) ?? levelLimitReason(opt.level);
  }

  function fundamentalOptionReason(kind: 'potency' | 'striking' | 'resilient' | 'reinforcing', value: number, opt: BuildOption | null): string | null {
    if (info.isSpecific && info.specificRunes) {
      if (kind === 'potency' && value < info.specificRunes.potency) return `Особый предмет: мощь нельзя опустить ниже +${info.specificRunes.potency}`;
      if (kind === 'striking' && value < info.specificRunes.striking) return 'Особый предмет: разящую руну нельзя опустить ниже базовой';
      if (kind === 'resilient' && value < info.specificRunes.resilient) return 'Особый предмет: руну стойкости нельзя опустить ниже базовой';
      if (kind === 'reinforcing' && value < info.specificRunes.reinforcing) return 'Особый предмет: руну упрочнения нельзя опустить ниже базовой';
    }
    return opt ? levelLimitReason(opt.level) : null;
  }

  /** Сводная проверка черновика (зеркалит validateCustomize в runes.ts). */
  const validation = $derived.by(() => {
    const hard: string[] = [];
    const soft: string[] = [];

    if (materialType && !selectedGrade) {
      hard.push('Для выбранного драгоценного материала нужно выбрать сорт');
    }

    if (info.kind !== 'shield' && property.length > maxSlots) {
      hard.push(
        maxSlots === 0
          ? 'Для свойственных рун нужна руна мощи (+1/+2/+3)'
          : `Свойственных рун ${property.length}, а свободных ячеек ${maxSlots} (по руне мощи${materialType === 'orichalcum' ? ' и орихалку' : ''})`,
      );
    }

    if (info.isSpecific && info.specificRunes) {
      const spec = info.specificRunes;
      const gradeRank = (g: MaterialGrade | null | undefined): number => (g === 'low' ? 1 : g === 'standard' ? 2 : g === 'high' ? 3 : 0);
      if (info.kind !== 'shield') {
        const sameProps = property.length === spec.property.length && property.every((p) => spec.property.includes(p));
        if (!sameProps) soft.push('Особый магический предмет: по правилам свойственные руны не добавляются и не снимаются');
        if (potency < spec.potency) soft.push(`Особый магический предмет: мощь нельзя опустить ниже +${spec.potency}`);
        if (info.kind === 'weapon' && striking < spec.striking) soft.push('Особый магический предмет: разящую руну нельзя опустить ниже базовой');
        if (info.kind === 'armor' && resilient < spec.resilient) soft.push('Особый магический предмет: руну стойкости нельзя опустить ниже базовой');
      } else if (reinforcing < spec.reinforcing) {
        soft.push('Особый магический щит: руну упрочнения нельзя опустить ниже базовой');
      }
      if ((info.specificMaterial?.type ?? null) !== materialType) {
        soft.push('Особый магический предмет: материал закреплён правилами предмета');
      } else if (info.specificMaterial?.type && info.specificMaterial.grade && gradeRank(materialGrade) < gradeRank(info.specificMaterial.grade)) {
        soft.push('Особый магический предмет: сорт материала нельзя понизить ниже базового');
      }
    }

    const checkRuneLevel = (opt: BuildOption | undefined) => {
      if (!opt || maxRuneLevel === null || !selectedGrade) return;
      if ((opt.level ?? 0) > maxRuneLevel) {
        soft.push(`Сорт материала «${selectedGrade.label.toLowerCase()}» держит руны не выше ${maxRuneLevel} уровня («${opt.name}» — ${opt.level} ур.)`);
      }
    };
    if (info.kind === 'weapon') {
      if (potency > 0) checkRuneLevel(potencyOptions.find((o) => o.summary['runeValue'] === potency));
      if (striking > 0) checkRuneLevel(strikingOptions.find((o) => o.summary['runeValue'] === striking));
    } else if (info.kind === 'armor') {
      if (potency > 0) checkRuneLevel(potencyOptions.find((o) => o.summary['runeValue'] === potency));
      if (resilient > 0) checkRuneLevel(resilientOptions.find((o) => o.summary['runeValue'] === resilient));
    } else if (reinforcing > 0) {
      checkRuneLevel(reinforcingOptions.find((o) => o.summary['runeValue'] === reinforcing));
    }

    for (const key of property) {
      const opt = propertyByKey.get(key);
      if (!opt) continue;
      checkRuneLevel(opt);
      const reason = propertyUsageReason(opt);
      if (reason) soft.push(`«${opt.name}»: ${reason}`);
    }

    return { hard, soft };
  });

  function runesPriceAndLevels(
    st: { potency: number; striking: number; resilient: number; reinforcing: number; property: string[] },
  ): { gp: number; levels: number[] } {
    const picked: BuildOption[] = [];
    if (info.kind === 'weapon') {
      if (st.potency > 0) {
        const o = potencyOptions.find((item) => item.summary['runeValue'] === st.potency);
        if (o) picked.push(o);
      }
      if (st.striking > 0) {
        const o = strikingOptions.find((item) => item.summary['runeValue'] === st.striking);
        if (o) picked.push(o);
      }
    } else if (info.kind === 'armor') {
      if (st.potency > 0) {
        const o = potencyOptions.find((item) => item.summary['runeValue'] === st.potency);
        if (o) picked.push(o);
      }
      if (st.resilient > 0) {
        const o = resilientOptions.find((item) => item.summary['runeValue'] === st.resilient);
        if (o) picked.push(o);
      }
    } else if (st.reinforcing > 0) {
      const o = reinforcingOptions.find((item) => item.summary['runeValue'] === st.reinforcing);
      if (o) picked.push(o);
    }
    for (const key of st.property) {
      const o = propertyByKey.get(key);
      if (o) picked.push(o);
    }
    return {
      gp: picked.reduce((sum, o) => sum + (Number(o.summary['price'] ?? 0) || 0), 0),
      levels: picked.map((o) => Number(o.level ?? 0) || 0),
    };
  }

  /** Живой пересчёт уровня, цены, доплаты и характеристик вещи. */
  const preview = $derived.by(() => {
    const nextRunes = runesPriceAndLevels({ potency, striking, resilient, reinforcing, property });
    const matPriceGp = selectedGrade ? selectedGrade.totalPriceGp : 0;

    let level = info.level;
    let priceCopper = info.priceCopper;

    if (info.isSpecific) {
      const specRunes = info.specificRunes ? runesPriceAndLevels(info.specificRunes) : { gp: 0, levels: [] };
      level = Math.max(info.baseLevel, selectedGrade?.level ?? 0, ...nextRunes.levels);
      priceCopper = info.basePriceCopper + Math.max(0, Math.round((nextRunes.gp - specRunes.gp) * 100));
    } else {
      const reinforcingGp = info.kind === 'shield' ? nextRunes.gp : 0;
      const nonReinforcingGp = info.kind === 'shield' ? 0 : nextRunes.gp;
      const combinedGp = nonReinforcingGp + matPriceGp;
      const baseOrCombined = combinedGp > 0 ? Math.max(Math.round(combinedGp * 100), info.basePriceCopper) : info.basePriceCopper;
      priceCopper = baseOrCombined + Math.round(reinforcingGp * 100);
      level = Math.max(info.baseLevel, selectedGrade?.level ?? 0, ...nextRunes.levels);
    }

    const optionPrice = (list: BuildOption[], val: number): number => {
      if (val <= 0) return 0;
      const opt = list.find((item) => item.summary['runeValue'] === val);
      return Number(opt?.summary['price'] ?? 0) || 0;
    };
    const fundamentalDelta = (list: BuildOption[], curVal: number, nextVal: number): number =>
      nextVal > 0 && nextVal !== curVal ? Math.max(0, optionPrice(list, nextVal) - optionPrice(list, curVal)) : 0;

    let totalDeltaGp = 0;
    if (info.kind === 'weapon') {
      totalDeltaGp += fundamentalDelta(potencyOptions, info.potency, potency);
      totalDeltaGp += fundamentalDelta(strikingOptions, info.striking, striking);
    } else if (info.kind === 'armor') {
      totalDeltaGp += fundamentalDelta(potencyOptions, info.potency, potency);
      totalDeltaGp += fundamentalDelta(resilientOptions, info.resilient, resilient);
    } else {
      totalDeltaGp += fundamentalDelta(reinforcingOptions, info.reinforcing, reinforcing);
    }

    if (info.kind !== 'shield') {
      const oldByFamily = new Map<string, number>();
      for (const key of info.property) {
        const oldOpt = propertyByKey.get(key);
        const fam = String(oldOpt?.summary['family'] ?? key);
        oldByFamily.set(fam, Number(oldOpt?.summary['price'] ?? 0) || 0);
      }
      for (const key of property) {
        if (info.property.includes(key)) continue;
        const nextOpt = propertyByKey.get(key);
        const nextPrice = Number(nextOpt?.summary['price'] ?? 0) || 0;
        const fam = String(nextOpt?.summary['family'] ?? key);
        const oldFamPrice = oldByFamily.get(fam);
        totalDeltaGp += oldFamPrice !== undefined ? Math.max(0, nextPrice - oldFamPrice) : nextPrice;
      }
    }

    if (selectedGrade && (materialType !== info.materialType || materialGrade !== info.materialGrade)) {
      const curMat = info.materialType ? info.materials.find((m) => m.type === info.materialType) : null;
      const curGrade = curMat && info.materialGrade ? curMat.grades.find((g) => g.grade === info.materialGrade) : null;
      const curMatGp = curGrade?.totalPriceGp ?? 0;
      totalDeltaGp += materialType === info.materialType ? Math.max(0, matPriceGp - curMatGp) : matPriceGp;
    }

    const deltaCopper = Math.max(0, Math.round(totalDeltaGp * 100)) * info.quantity;

    let shieldHardness = info.shield?.baseHardness ?? 0;
    let shieldMaxHP = info.shield?.baseMaxHP ?? 0;
    if (info.kind === 'shield' && info.shield) {
      const fromMatHardness = info.isSpecific
        ? Math.max(info.shield.baseHardness, selectedGrade?.hardness ?? info.shield.baseHardness)
        : (selectedGrade?.hardness ?? info.shield.baseHardness);
      const fromMatHP = info.isSpecific
        ? Math.max(info.shield.baseMaxHP, selectedGrade?.maxHP ?? info.shield.baseMaxHP)
        : (selectedGrade?.maxHP ?? info.shield.baseMaxHP);
      const reinfOpt = reinforcing > 0 ? reinforcingOptions.find((o) => o.summary['runeValue'] === reinforcing) : null;
      const hBonus = (reinfOpt?.summary['hardness'] as { increase: number; max: number } | undefined) ?? null;
      const hpBonus = (reinfOpt?.summary['maxHP'] as { increase: number; max: number } | undefined) ?? null;
      const sumH = fromMatHardness + (hBonus?.increase ?? 0);
      shieldHardness = hBonus && sumH > hBonus.max ? Math.max(fromMatHardness, hBonus.max) : sumH;
      const sumHP = fromMatHP + (hpBonus?.increase ?? 0);
      shieldMaxHP = hpBonus && sumHP > hpBonus.max ? Math.max(fromMatHP, hpBonus.max) : sumHP;
    }

    const weaponDice = info.weapon ? Math.max(info.weapon.baseDice, striking > 0 ? striking + 1 : info.weapon.baseDice) : 1;

    return { level, priceCopper, deltaCopper, shieldHardness, shieldMaxHP, weaponDice };
  });

  const nameChanged = $derived(
    nameDraft.trim() !== (info.customName ?? '').trim() && (Boolean(info.baseName) || Boolean(nameDraft.trim())),
  );
  const propertyChanged = $derived(
    property.length !== info.property.length || property.some((key, index) => key !== info.property[index]),
  );
  const hasChanges = $derived(
    potency !== info.potency ||
      striking !== info.striking ||
      resilient !== info.resilient ||
      reinforcing !== info.reinforcing ||
      propertyChanged ||
      materialType !== info.materialType ||
      (materialType ? materialGrade !== info.materialGrade : false) ||
      nameChanged,
  );

  const notEnoughCoins = $derived(!hideSpendCoins && spendCoins && preview.deltaCopper > coinsCopper);
  const canApply = $derived(
    !busy &&
      !loading &&
      hasChanges &&
      validation.hard.length === 0 &&
      (!strict || validation.soft.length === 0) &&
      !notEnoughCoins,
  );

  const tabs = $derived.by((): { id: TabId; label: string; badge?: string }[] => {
    if (info.kind === 'weapon') {
      return [
        { id: 'potency', label: 'Мощь', badge: potency > 0 ? `+${potency}` : undefined },
        { id: 'striking', label: 'Разящая', badge: striking > 0 ? `${striking + 1}к` : undefined },
        { id: 'property', label: 'Свойства', badge: `${property.length}/${maxSlots}` },
        { id: 'material', label: 'Материал', badge: selectedMaterial ? '✓' : undefined },
      ];
    }
    if (info.kind === 'armor') {
      return [
        { id: 'potency', label: 'Мощь', badge: potency > 0 ? `+${potency}` : undefined },
        { id: 'resilient', label: 'Стойкость', badge: resilient > 0 ? `+${resilient}` : undefined },
        { id: 'property', label: 'Свойства', badge: `${property.length}/${maxSlots}` },
        { id: 'material', label: 'Материал', badge: selectedMaterial ? '✓' : undefined },
      ];
    }
    return [
      { id: 'reinforcing', label: 'Упрочнение', badge: reinforcing > 0 ? `${reinforcing}` : undefined },
      { id: 'material', label: 'Материал', badge: selectedMaterial ? '✓' : undefined },
    ];
  });

  const flagCount = $derived((onlyCompatible ? 1 : 0) + (remasterOnly ? 1 : 0));

  function compareRunes(a: BuildOption, b: BuildOption): number {
    if (sortBy === 'name') {
      return a.name.localeCompare(b.name, 'ru') || (a.level ?? 0) - (b.level ?? 0);
    }
    return (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name, 'ru');
  }

  /** Отфильтрованный и отсортированный список свойственных рун . */
  const filteredProperty = $derived.by(() => {
    const needle = normalize(search.trim());
    const named: BuildOption[] = [];
    const byTrait: BuildOption[] = [];
    const byText: BuildOption[] = [];

    for (const opt of propertyOptions) {
      const key = String(opt.summary['runeValue'] ?? '');
      const selected = property.includes(key);
      if (remasterOnly && !opt.remaster && !selected) continue;
      const rarityKey = opt.rarity || 'common';
      if (rarities[rarityKey] === false && !selected) continue;
      if (onlyCompatible && !selected && propertyOptionReason(opt) !== null) continue;

      if (!needle) {
        named.push(opt);
        continue;
      }
      const shortName = String(opt.summary['shortName'] ?? '');
      const usageLabel = String(opt.summary['usageLabel'] ?? '');
      if (
        normalize(opt.name).includes(needle) ||
        opt.nameEn.toLowerCase().includes(needle) ||
        normalize(shortName).includes(needle)
      ) {
        named.push(opt);
      } else if (
        (opt.traitLabels ?? []).some((label) => normalize(label).includes(needle)) ||
        opt.traits.some((slug) => slug.includes(needle)) ||
        normalize(usageLabel).includes(needle)
      ) {
        byTrait.push(opt);
      } else if (bodyHits?.has(opt.uuid)) {
        byText.push(opt);
      }
    }

    named.sort(compareRunes);
    byTrait.sort(compareRunes);
    byText.sort(compareRunes);
    return [...named, ...byTrait, ...byText];
  });

  const filteredMaterials = $derived.by(() => {
    const needle = normalize(matSearch.trim());
    if (!needle) return info.materials;
    return info.materials.filter(
      (mat) =>
        normalize(mat.label).includes(needle) ||
        mat.type.toLowerCase().includes(needle) ||
        normalize(mat.description).includes(needle),
    );
  });

  /** Находит другую ступень того же семейства (например, «Пылающая» при клике на «Большая пылающая»). */
  function sameFamilySelected(opt: BuildOption): string | null {
    const key = String(opt.summary['runeValue'] ?? '');
    const family = String(opt.summary['family'] ?? key);
    for (const activeKey of property) {
      if (activeKey === key) continue;
      const activeOpt = propertyByKey.get(activeKey);
      const activeFam = String(activeOpt?.summary['family'] ?? activeKey);
      if (activeFam === family) return activeKey;
    }
    return null;
  }

  function toggleProperty(opt: BuildOption): void {
    const key = String(opt.summary['runeValue'] ?? '');
    if (!key) return;
    if (property.includes(key)) {
      property = property.filter((k) => k !== key);
      return;
    }
    const replaceKey = sameFamilySelected(opt);
    if (replaceKey) {
      property = property.map((k) => (k === replaceKey ? key : k));
      return;
    }
    if (property.length >= maxSlots) return;
    property = [...property, key];
  }

  function removeProperty(key: string): void {
    property = property.filter((k) => k !== key);
  }

  function selectMaterial(mat: MaterialOption, grade: MaterialGrade): void {
    materialType = mat.type;
    materialGrade = grade;
  }

  function clearMaterial(): void {
    materialType = null;
    materialGrade = null;
  }

  function runeLabel(kind: 'potency' | 'striking' | 'resilient' | 'reinforcing', value: number): string {
    const list = kind === 'potency' ? potencyOptions : kind === 'striking' ? strikingOptions : kind === 'resilient' ? resilientOptions : reinforcingOptions;
    const found = list.find((o) => o.summary['runeValue'] === value);
    return String(found?.summary['shortName'] ?? found?.name ?? `+${value}`);
  }

  function fundamentalHint(kind: 'potency' | 'striking' | 'resilient' | 'reinforcing', value: number, opt: BuildOption): string {
    if (kind === 'potency') {
      const slotsWord = value === 1 ? '1 ячейка' : `${value} ячейки`;
      return info.kind === 'weapon' ? `+${value} к атаке · ${slotsWord}` : `+${value} к КБ · ${slotsWord}`;
    }
    if (kind === 'striking') {
      const dice = Number(opt.summary['dice'] ?? value + 1);
      return `${dice} кости урона (${dice}${info.weapon?.die ?? ''})`;
    }
    if (kind === 'resilient') return `+${value} к спасброскам`;
    const h = opt.summary['hardness'] as { increase: number; max: number } | undefined;
    const hp = opt.summary['maxHP'] as { increase: number; max: number } | undefined;
    if (h && hp) return `Твёрдость +${h.increase} (до ${h.max}) · ОЗ +${hp.increase} (до ${hp.max})`;
    return '';
  }

  const canOpenCard = (uuid: string | null | undefined): boolean => Boolean(oncard && uuid && !uuid.startsWith('rune:'));

  async function apply(): Promise<void> {
    if (!canApply) return;
    saveError = '';
    const input: ItemCustomizeInput = {
      materialType,
      materialGrade: materialType ? materialGrade : null,
      spendCoins: !hideSpendCoins && spendCoins && preview.deltaCopper > 0,
    };
    if (info.kind === 'weapon') {
      input.potency = potency;
      input.striking = striking;
      input.property = [...property];
    } else if (info.kind === 'armor') {
      input.potency = potency;
      input.resilient = resilient;
      input.property = [...property];
    } else {
      input.reinforcing = reinforcing;
    }
    if (nameChanged) {
      input.customName = nameDraft.trim() || null;
    }
    const err = await onsave(input);
    if (!err) {
      onclose();
    } else {
      saveError = err;
    }
  }
</script>

<div class="shade" style="z-index: {zIndex}">
  <div class="window" role="dialog" aria-label="Настроить: {info.name}">
    <div class="window-head">
      <div class="head-titles">
        <h3>Настроить: {info.name}</h3>
        <div class="dim small">
          {KIND_LABELS[info.kind]}{#if info.isSpecific} · особый магический предмет{/if}
        </div>
      </div>
      <button class="plain" onclick={onclose}>Закрыть</button>
    </div>

    <!-- Сводка по текущему черновику: уровень, цена, характеристики и активные руны/материал. -->
    <div class="summary-box">
      <div class="stats-row">
        <span>Ур. <b>{preview.level}</b></span>
        <span>Цена <b>{coinsText(preview.priceCopper)}</b>{#if preview.deltaCopper > 0} <span class="delta">(+{coinsText(preview.deltaCopper)})</span>{/if}</span>
        {#if info.kind === 'weapon' && info.weapon}
          <span>Атака <b>{potency > 0 ? `+${potency}` : '+0'}</b></span>
          <span>Урон <b>{preview.weaponDice}{info.weapon.die}</b></span>
        {:else if info.kind === 'armor' && info.armor}
          <span>КБ <b>+{info.armor.acBonusBase + potency}</b></span>
          {#if resilient > 0}<span>Спасброски <b>+{resilient}</b></span>{/if}
        {:else if info.kind === 'shield' && info.shield}
          <span>КБ <b>+{info.shield.acBonus}</b></span>
          <span>Тв. <b>{preview.shieldHardness}</b></span>
          <span>ОЗ <b>{preview.shieldMaxHP}</b> <span class="dim">(ПЛ {Math.floor(preview.shieldMaxHP / 2)})</span></span>
        {/if}
        <button class="small name-toggle" class:on={Boolean(nameDraft.trim())} onclick={() => (editName = !editName)} title="Изменить название предмета">
          ✎ {nameDraft.trim() ? 'Своё имя' : 'Название'}
        </button>
      </div>

      {#if editName}
        <div class="name-row">
          <input
            class="grow"
            type="text"
            maxlength="80"
            placeholder={info.baseName ? 'Автоматически по рунам и материалу' : 'Название предмета'}
            bind:value={nameDraft}
            aria-label="Название предмета"
          />
          {#if info.baseName && nameDraft.trim()}
            <button class="small" title="Вернуть автоматическое название по рунам и материалу" onclick={() => (nameDraft = '')}>Авто</button>
          {/if}
        </div>
        {#if info.baseName}
          <div class="dim small">Оставь пустым — название соберётся само по рунам и материалу.</div>
        {/if}
      {/if}

      {#if info.kind !== 'shield'}
        <div class="slots-line" class:over={property.length > maxSlots}>
          <span>
            Свойственные руны: <b>{property.length} из {maxSlots}</b>
            {#if property.length > maxSlots}
              <span class="bad-text"> — лишних {property.length - maxSlots}</span>
            {:else if maxSlots === 0}
              <span class="dim"> — для ячеек нужна руна «Мощь»</span>
            {:else}
              <span class="dim"> (свободно {freeSlots}{#if materialType === 'orichalcum'}, вкл. +1 от орихалка{/if})</span>
            {/if}
          </span>
        </div>
      {/if}

      <!-- Плашки выбранного: всё, что стоит на предмете, можно снять в одно касание. -->
      {#if potency > 0 || striking > 0 || resilient > 0 || reinforcing > 0 || property.length > 0 || selectedMaterial}
        <div class="active-chips">
          {#if info.kind !== 'shield' && potency > 0}
            <span class="chip fund">Мощь +{potency}<button class="plain x" aria-label="Снять мощь" onclick={() => (potency = 0)}>×</button></span>
          {/if}
          {#if info.kind === 'weapon' && striking > 0}
            <span class="chip fund">{runeLabel('striking', striking)}<button class="plain x" aria-label="Снять разящую" onclick={() => (striking = 0)}>×</button></span>
          {/if}
          {#if info.kind === 'armor' && resilient > 0}
            <span class="chip fund">{runeLabel('resilient', resilient)}<button class="plain x" aria-label="Снять стойкость" onclick={() => (resilient = 0)}>×</button></span>
          {/if}
          {#if info.kind === 'shield' && reinforcing > 0}
            <span class="chip fund">{runeLabel('reinforcing', reinforcing)}<button class="plain x" aria-label="Снять упрочнение" onclick={() => (reinforcing = 0)}>×</button></span>
          {/if}
          {#each property as key (key)}
            {@const opt = propertyByKey.get(key)}
            <span class="chip prop">{opt?.name ?? key}<button class="plain x" aria-label="Снять руну {opt?.name ?? key}" onclick={() => removeProperty(key)}>×</button></span>
          {/each}
          {#if selectedMaterial}
            <span class="chip mat">
              {selectedMaterial.label}{#if selectedGrade} ({selectedGrade.label.toLowerCase()}){/if}
              <button class="plain x" aria-label="Убрать драгоценный материал" onclick={clearMaterial}>×</button>
            </span>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Вкладки окна «Настроить» : Мощь / Разящая (Стойкость / Упрочнение) / Свойства / Материал. -->
    <div class="tab-row" role="tablist">
      {#each tabs as item (item.id)}
        <button
          role="tab"
          class="ptab"
          class:active={tab === item.id}
          aria-selected={tab === item.id}
          onclick={() => {
            tab = item.id;
            flagsOpen = false;
          }}
        >
          {item.label}{#if item.badge}<span class="tbadge">{item.badge}</span>{/if}
        </button>
      {/each}
    </div>

    {#if tab === 'property'}
      <input
        class="search"
        type="search"
        placeholder="Поиск: название, признак («огонь», «яд»), слово из описания"
        bind:value={search}
      />
      <div class="filters">
        {#each RARITY_BOXES as [id, label] (id)}
          <label>
            <input
              type="checkbox"
              checked={rarities[id] !== false}
              onchange={(event) => (rarities = { ...rarities, [id]: event.currentTarget.checked })}
            />
            {label}
          </label>
        {/each}
        <span class="flags-wrap">
          <button class="small flags-button" class:on={flagCount > 0} aria-expanded={flagsOpen} onclick={() => (flagsOpen = !flagsOpen)}>
            Фильтр{flagCount ? ` · ${flagCount}` : ''} ▾
          </button>
          {#if flagsOpen}
            <span class="flags-menu">
              <label><input type="checkbox" bind:checked={onlyCompatible} /> только подходящие</label>
              <label title="Только записи из книг ремастера"><input type="checkbox" bind:checked={remasterOnly} /> только ремастер</label>
            </span>
          {/if}
        </span>
        <span class="sort-seg" role="group" aria-label="Порядок списка">
          <button class="small" class:on={sortBy === 'level'} onclick={() => (sortBy = 'level')}>По ур.</button>
          <button class="small" class:on={sortBy === 'name'} onclick={() => (sortBy = 'name')}>А–Я</button>
        </span>
        {#if !loading}<span class="dim count-note">{filteredProperty.length}</span>{/if}
      </div>
    {:else if tab === 'material'}
      <input class="search" type="search" placeholder="Найти материал: серебро, холодное железо, адамантин…" bind:value={matSearch} />
    {/if}

    <!-- Содержимое выбранной вкладки -->
    <div class="list">
      {#if loading && tab !== 'material'}
        <p class="dim pad">Загружаю список рун…</p>
      {:else if loadError && tab !== 'material'}
        <p class="bad pad">{loadError}</p>
      {:else if tab === 'potency' || tab === 'striking' || tab === 'resilient' || tab === 'reinforcing'}
        {@const currentVal = tab === 'potency' ? potency : tab === 'striking' ? striking : tab === 'resilient' ? resilient : reinforcing}
        {@const list = tab === 'potency' ? potencyOptions : tab === 'striking' ? strikingOptions : tab === 'resilient' ? resilientOptions : reinforcingOptions}
        {@const clearReason = fundamentalOptionReason(tab, 0, null)}
        <div class="row" class:current={currentVal === 0}>
          <button
            class="row-main"
            disabled={strict && Boolean(clearReason)}
            onclick={() => {
              if (tab === 'potency') potency = 0;
              else if (tab === 'striking') striking = 0;
              else if (tab === 'resilient') resilient = 0;
              else reinforcing = 0;
            }}
          >
            <span class="check-dot" class:on={currentVal === 0}>{currentVal === 0 ? '✓' : ''}</span>
            <span class="grow">
              <span class="row-name">Без руны</span>
              {#if clearReason}<span class="reason-line" class:warn-text={!strict}>{!strict ? `Проверь сам: ${clearReason}` : clearReason}</span>{/if}
            </span>
          </button>
        </div>

        {#each list as opt (opt.uuid)}
          {@const val = Number(opt.summary['runeValue'] ?? 0)}
          {@const active = currentVal === val}
          {@const reason = fundamentalOptionReason(tab, val, opt)}
          {@const hint = fundamentalHint(tab, val, opt)}
          <div class="row" class:current={active} class:off={Boolean(reason) && !active}>
            <button
              class="row-main"
              disabled={strict && Boolean(reason) && !active}
              onclick={() => {
                const next = active ? 0 : val;
                if (tab === 'potency') potency = next;
                else if (tab === 'striking') striking = next;
                else if (tab === 'resilient') resilient = next;
                else reinforcing = next;
              }}
            >
              <span class="check-dot" class:on={active}>{active ? '✓' : ''}</span>
              <ItemIcon img={opt.img} kind="equipment" size={28} />
              <span class="grow">
                <span
                  class="row-name"
                  class:rarity-uncommon={opt.rarity === 'uncommon'}
                  class:rarity-rare={opt.rarity === 'rare'}
                  class:rarity-unique={opt.rarity === 'unique'}
                  title={opt.rarity && RARITY_LABELS[opt.rarity] ? `Редкость: ${RARITY_LABELS[opt.rarity]}` : undefined}
                >
                  {opt.name}
                </span>
                {#if hint}<span class="dim small block">{hint}</span>{/if}
                {#if reason}<span class="reason-line" class:warn-text={!strict}>{!strict ? `Проверь сам: ${reason}` : reason}</span>{/if}
              </span>
              <span class="meta-col">
                <span class="row-level">{opt.level ?? 0}</span>
                <span class="dim small">{opt.summary['priceText']}</span>
              </span>
            </button>
            {#if canOpenCard(opt.uuid)}
              <button class="info" aria-label="Описание: {opt.name}" title="Описание" onclick={() => oncard?.(opt.uuid, opt.name)}>i</button>
            {/if}
          </div>
        {/each}
      {:else if tab === 'property'}
        {#if info.isSpecific}
          <p class="dim small pad-note">Особый магический предмет: по правилам свойственные руны не добавляются и не снимаются.</p>
        {/if}
        {#each filteredProperty as opt (opt.uuid)}
          {@const key = String(opt.summary['runeValue'] ?? '')}
          {@const active = property.includes(key)}
          {@const replaceKey = sameFamilySelected(opt)}
          {@const reason = propertyOptionReason(opt)}
          {@const noSpace = !active && !replaceKey && property.length >= maxSlots}
          {@const blocked = !active && (noSpace || (strict && Boolean(reason)))}
          <div class="row" class:current={active} class:off={blocked || Boolean(reason)}>
            <button
              class="row-main"
              disabled={blocked}
              onclick={() => toggleProperty(opt)}
            >
              <span class="check-box" class:on={active}>{active ? '✓' : ''}</span>
              <ItemIcon img={opt.img} kind="equipment" size={28} />
              <span class="grow">
                <span
                  class="row-name"
                  class:rarity-uncommon={opt.rarity === 'uncommon'}
                  class:rarity-rare={opt.rarity === 'rare'}
                  class:rarity-unique={opt.rarity === 'unique'}
                  title={opt.rarity && RARITY_LABELS[opt.rarity] ? `Редкость: ${RARITY_LABELS[opt.rarity]}` : undefined}
                >
                  {opt.name}
                  {#if replaceKey}<span class="tag">заменит «{propertyByKey.get(replaceKey)?.name ?? replaceKey}»</span>{/if}
                </span>
                {#if opt.nameEn && opt.nameEn !== opt.name}<span class="dim small block">{opt.nameEn}</span>{/if}
                {#if opt.summary['usageLabel']}<span class="dim small block">{opt.summary['usageLabel']}</span>{/if}
                {#if reason}
                  <span class="reason-line" class:warn-text={!strict}>{!strict ? `Проверь сам: ${reason}` : reason}</span>
                {:else if noSpace}
                  <span class="dim small block">{maxSlots === 0 ? 'Нужна руна «Мощь»' : 'Нет свободных ячеек'}</span>
                {/if}
              </span>
              <span class="meta-col">
                <span class="row-level">{opt.level ?? 0}</span>
                <span class="dim small">{opt.summary['priceText']}</span>
              </span>
            </button>
            {#if canOpenCard(opt.uuid)}
              <button class="info" aria-label="Описание: {opt.name}" title="Описание" onclick={() => oncard?.(opt.uuid, opt.name)}>i</button>
            {/if}
          </div>
        {:else}
          <p class="dim pad">{search.trim().length >= 3 && bodyHits === null ? 'Ищу…' : 'Ничего не нашлось.'}</p>
        {/each}
      {:else}
        <!-- Вкладка «Материал» -->
        {#if info.isSpecific}
          <p class="dim small pad-note">Особый магический предмет: материал закреплён правилами предмета.</p>
        {/if}
        {@const plainBlocked = strict && info.isSpecific && Boolean(info.specificMaterial?.type)}
        <div class="row" class:current={!materialType}>
          <button class="row-main" disabled={plainBlocked} onclick={clearMaterial}>
            <span class="check-dot" class:on={!materialType}>{!materialType ? '✓' : ''}</span>
            <span class="grow">
              <span class="row-name">Обычный (без драгоценного материала)</span>
              <span class="dim small block">Без ограничения по уровню рун</span>
            </span>
          </button>
        </div>

        {#each filteredMaterials as mat (mat.type)}
          {@const activeMat = materialType === mat.type}
          {@const matLocked = strict && info.isSpecific && (info.specificMaterial?.type ?? null) !== mat.type}
          <div class="mat-card" class:current={activeMat} class:off={matLocked}>
            <div class="mat-head">
              <div class="grow">
                <span
                  class="row-name"
                  class:rarity-uncommon={mat.rarity === 'uncommon'}
                  class:rarity-rare={mat.rarity === 'rare'}
                  class:rarity-unique={mat.rarity === 'unique'}
                  title={mat.rarity && RARITY_LABELS[mat.rarity] ? `Редкость: ${RARITY_LABELS[mat.rarity]}` : undefined}
                >
                  {mat.label}
                  {#if mat.type === 'orichalcum'}<span class="tag good-tag">+1 ячейка рун</span>{/if}
                </span>
                {#if mat.description}<div class="dim small mat-desc">{mat.description}</div>{/if}
              </div>
              {#if canOpenCard(mat.uuid)}
                <button class="info" aria-label="Описание: {mat.label}" title="Описание" onclick={() => oncard?.(mat.uuid!, mat.label)}>i</button>
              {/if}
            </div>
            <div class="grades">
              {#each mat.grades as g (g.grade)}
                {@const activeGrade = activeMat && materialGrade === g.grade}
                <button
                  class="grade-btn"
                  class:active={activeGrade}
                  disabled={matLocked}
                  onclick={() => selectMaterial(mat, g.grade)}
                >
                  <span class="grade-top">
                    <b>{g.label}</b>
                    <span class="dim">Ур. {g.level}</span>
                  </span>
                  <span class="grade-sub">
                    <span>{gpText(g.totalPriceGp)}</span>
                    <span class="dim">{g.maxRuneLevel !== null ? `руны ≤ ${g.maxRuneLevel} ур.` : 'любые руны'}</span>
                  </span>
                  {#if info.kind === 'shield' && g.hardness !== null && g.maxHP !== null}
                    <span class="dim small">Тв. {g.hardness} · ОЗ {g.maxHP}</span>
                  {/if}
                </button>
              {/each}
            </div>
          </div>
        {:else}
          <p class="dim pad">Ничего не нашлось.</p>
        {/each}
      {/if}
    </div>

    <!-- Ошибки и предупреждения правил -->
    {#if validation.hard.length || validation.soft.length || saveError}
      <div class="issues">
        {#each validation.hard as msg (msg)}
          <div class="bad small">✗ {msg}</div>
        {/each}
        {#each validation.soft as msg (msg)}
          <div class={strict ? 'bad small' : 'warn small'}>{strict ? '✗ ' : 'Проверь сам: '}{msg}</div>
        {/each}
        {#if saveError}<div class="bad small">{saveError}</div>{/if}
      </div>
    {/if}

    <!-- Низ окна: галочка списания цены (по умолчанию снята) и кнопки -->
    <div class="footer">
      {#if !hideSpendCoins}
        <label class="spend" class:dim={preview.deltaCopper === 0}>
          <input type="checkbox" disabled={preview.deltaCopper === 0} bind:checked={spendCoins} />
          <span>
            Списать за руны и материал{#if preview.deltaCopper > 0}: <b>{coinsText(preview.deltaCopper)}</b>{:else} (доплаты нет){/if}
          </span>
        </label>
        {#if notEnoughCoins}
          <div class="bad small">Не хватает монет: есть {coinsText(coinsCopper)}</div>
        {/if}
      {/if}
      <div class="actions">
        <button class="plain" disabled={busy} onclick={onclose}>Отмена</button>
        <button class="primary" disabled={!canApply} onclick={() => void apply()}>
          {busy ? 'Сохраняю…' : 'Применить'}
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    /* Ниже карточки с описанием (z-index 40): её открывают из этого окна кнопкой «i». */
    z-index: 30;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: calc(var(--safe-top, 0px) + clamp(8px, 4vh, 36px)) 10px calc(var(--safe-bottom, 0px) + 10px);
    background: rgba(0, 0, 0, 0.65);
  }

  .window {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(660px, 100%);
    max-height: 100%;
    padding: 12px;
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    background: var(--bg-raised);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }

  .window-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .head-titles {
    min-width: 0;
  }

  .window-head h3 {
    font-size: 17px;
    overflow-wrap: anywhere;
  }

  .summary-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-inset);
  }

  .stats-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    font-size: 13px;
  }

  .stats-row b {
    color: var(--gold-bright);
  }

  .delta {
    margin-left: 4px;
    color: var(--warn);
    font-size: 12px;
  }

  .name-toggle {
    margin-left: auto;
    padding: 2px 8px;
    font-size: 12px;
  }

  .name-toggle.on {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .name-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .slots-line {
    font-size: 13px;
  }

  .slots-line.over {
    color: var(--bad);
  }

  .active-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px 2px 9px;
    border: 1px solid var(--line-strong);
    border-radius: 14px;
    font-size: 12px;
    background: var(--bg-panel);
  }

  .chip.fund {
    border-color: var(--gold);
    background: var(--green-dark);
    color: var(--gold-bright);
  }

  .chip.prop {
    border-color: var(--green-bright);
    background: var(--green-shade);
  }

  .chip.mat {
    border-color: var(--info);
  }

  .x {
    padding: 0 5px;
    font-size: 15px;
    line-height: 1;
  }

  .tab-row {
    display: flex;
    gap: 16px;
    overflow-x: auto;
    scrollbar-width: none;
    flex: none;
    border-bottom: 1px solid var(--line);
    padding: 0 2px;
  }

  .ptab {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 0 5px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    font-size: 13px;
    white-space: nowrap;
    background: transparent;
    color: var(--text-dim);
  }

  .ptab.active {
    background: transparent;
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .tbadge {
    font-size: 11px;
    color: var(--gold);
  }

  .search {
    width: 100%;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    font-size: 13px;
  }

  .sort-seg {
    display: inline-flex;
  }

  .sort-seg button {
    padding: 3px 8px;
    font-size: 12px;
    border-radius: 0;
  }

  .sort-seg button:first-child {
    border-radius: var(--radius) 0 0 var(--radius);
  }

  .sort-seg button:last-child {
    border-radius: 0 var(--radius) var(--radius) 0;
    margin-left: -1px;
  }

  .sort-seg button.on {
    background: var(--green-deep);
    border-color: var(--gold);
    color: var(--gold-bright);
    z-index: 1;
  }

  .flags-wrap {
    position: relative;
  }

  .flags-button.on {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .flags-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    min-width: 210px;
    background: var(--bg-panel);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
    white-space: nowrap;
  }

  .count-note {
    margin-left: auto;
  }

  .list {
    flex: 1;
    min-height: 140px;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-inset);
    -webkit-overflow-scrolling: touch;
  }

  .row {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--line);
  }

  .row.current {
    background: var(--green-shade);
  }

  .row.off .row-name {
    color: var(--text-faint);
  }

  .row-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 7px 10px;
    border: none;
    border-radius: 0;
    background: transparent;
    text-align: left;
  }

  .row-main:disabled {
    opacity: 0.7;
  }

  .check-dot,
  .check-box {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: 1px solid var(--line-strong);
    font-size: 12px;
    color: var(--gold-bright);
  }

  .check-dot {
    border-radius: 50%;
  }

  .check-box {
    border-radius: 4px;
  }

  .check-dot.on,
  .check-box.on {
    border-color: var(--gold);
    background: var(--green-deep);
  }

  .grow {
    flex: 1;
    min-width: 0;
  }

  .row-name {
    display: block;
    overflow-wrap: anywhere;
  }

  .row-name.rarity-uncommon {
    color: #e89b48;
  }

  .row-name.rarity-rare {
    color: #6fa3ff;
  }

  .row-name.rarity-unique {
    color: #c485f2;
  }

  .row.off .row-name.rarity-uncommon,
  .row.off .row-name.rarity-rare,
  .row.off .row-name.rarity-unique {
    opacity: 0.65;
  }

  .block {
    display: block;
  }

  .meta-col {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1px;
    white-space: nowrap;
  }

  .row-level {
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-size: 14px;
  }

  .info {
    flex: none;
    width: 38px;
    border: none;
    border-left: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    font-family: var(--font-head);
    font-style: italic;
    font-weight: 700;
    color: var(--gold-bright);
  }

  .tag {
    margin-left: 6px;
    padding: 0 6px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    font-size: 11px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .tag.good-tag {
    border-color: var(--good);
    color: var(--good);
  }

  .reason-line {
    display: block;
    font-size: 12px;
    color: var(--bad);
  }

  .reason-line.warn-text {
    color: var(--warn);
  }

  .mat-card {
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .mat-card.current {
    background: var(--green-shade);
  }

  .mat-card.off {
    opacity: 0.65;
  }

  .mat-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }

  .mat-head .info {
    height: 30px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .mat-desc {
    margin-top: 2px;
    overflow-wrap: anywhere;
  }

  .grades {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 6px;
  }

  .grade-btn {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    text-align: left;
    font-size: 12px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }

  .grade-btn.active {
    background: var(--green-deep);
    border-color: var(--gold);
  }

  .grade-btn.active b {
    color: var(--gold-bright);
  }

  .grade-top,
  .grade-sub {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }

  .issues {
    max-height: 92px;
    overflow-y: auto;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-inset);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 2px;
  }

  .spend {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .spend b {
    color: var(--gold-bright);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  button.small {
    padding: 4px 9px;
    font-size: 12px;
  }

  button.plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .pad {
    padding: 10px 12px;
    margin: 0;
  }

  .pad-note {
    padding: 6px 10px;
    margin: 0;
    border-bottom: 1px solid var(--line);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .bad,
  .bad-text {
    color: var(--bad);
  }

  .warn {
    color: var(--warn);
  }
</style>
