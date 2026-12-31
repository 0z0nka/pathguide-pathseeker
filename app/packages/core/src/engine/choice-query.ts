/**
 * Быстрый подбор вариантов для правила «выбери одно из…» (ChoiceSet с отбором по библиотеке).
 *
 * Родной код системы на каждый такой вопрос поднимает все компендиумы с предметами нужного вида целиком:
 * «Учение жреца» — это все семь с половиной тысяч черт, две-три секунды на ноутбуке и сотни мегабайт памяти.
 * На телефоне так нельзя. Почти у каждого такого правила в условии отбора есть простое требование:
 * признак, служебная метка, категория или уровень. По нему база сама отдаёт десяток-другой записей,
 * а дальше работает то же условие системы — результат тот же, что у родного кода.
 *
 * Если простого требования в условии нет, а вид предметов большой, остаётся родной путь.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CompendiumProvider } from '../foundry/document.ts';
import { Hooks } from '../foundry/runtime.ts';

type Any = any;
const G = globalThis as Any;

type Narrow = { trait?: string; tag?: string; category?: string; level?: number };

/** Простые требования верхнего уровня: условие — список, все его части должны выполняться. */
function narrowOf(statements: Any[], itemType: string): Narrow {
  const narrow: Narrow = {};
  for (const statement of statements) {
    if (typeof statement !== 'string') continue;
    const [scope, kind, ...rest] = statement.split(':');
    const value = rest.join(':');
    if (scope !== 'item' || !value) continue;
    if (kind === 'trait' && !narrow.trait) narrow.trait = value;
    else if (kind === 'tag' && !narrow.tag) narrow.tag = value;
    else if (kind === 'category' && itemType === 'feat' && !narrow.category) narrow.category = value;
    else if (kind === 'level' && /^\d+$/.test(value) && narrow.level === undefined) narrow.level = Number(value);
  }
  return narrow;
}

/** Виды предметов, которых в библиотеке немного: их можно перебрать и без простого требования. */
const SMALL_TYPES = new Set(['deity', 'heritage', 'ancestry', 'background', 'class', 'shield', 'armor']);

export function installFastChoiceQuery(provider: CompendiumProvider): void {
  const ChoiceSet = G.game?.pf2e?.RuleElements?.builtin?.ChoiceSet;
  if (!ChoiceSet?.prototype || typeof ChoiceSet.prototype.queryCompendium !== 'function' || typeof provider.find !== 'function') return;
  const original = ChoiceSet.prototype.queryCompendium;
  const find = provider.find.bind(provider);

  ChoiceSet.prototype.queryCompendium = async function (this: Any, choices: Any, actorRollOptions: string[], tempItems: Any[]): Promise<Any[]> {
    try {
      const Predicate = G.game.pf2e.Predicate;
      const sluggify = G.game.pf2e.system.sluggify;
      const statements = Array.isArray(choices?.filter) ? this.resolveInjectedProperties(choices.filter) : null;
      const filter = statements ? new Predicate(statements) : null;
      if (!filter || !filter.isValid || filter.length === 0) return original.call(this, choices, actorRollOptions, tempItems);
      const itemType = typeof choices.itemType === 'string' && choices.itemType in G.CONFIG.PF2E.Item.documentClasses ? choices.itemType : 'feat';
      const narrow = narrowOf(statements, itemType);
      const narrowed = Boolean(narrow.trait || narrow.tag || narrow.category || narrow.level !== undefined);
      if (!narrowed && !SMALL_TYPES.has(itemType)) return original.call(this, choices, actorRollOptions, tempItems);

      const Item = G.CONFIG.Item.documentClass;
      const found = find({ type: itemType, pack: typeof choices.pack === 'string' ? choices.pack : null, ...narrow });
      const parentRollOptions = this.item.getRollOptions('parent');
      const candidates: Any[] = found
        .map(({ pack, source }) => new Item(source, { pack }))
        .concat(G.game.items.filter((item: Any) => item.type === itemType))
        .filter((item: Any) => filter.test([...item.getRollOptions('item'), ...parentRollOptions, ...actorRollOptions]));

      const existing = new Map<string, number>();
      const actor = this.actor;
      for (const feat of [...actor.itemTypes.feat, ...tempItems.filter((item: Any) => item.type === 'feat')]) {
        const slug = feat.slug ?? sluggify(feat.name);
        existing.set(slug, (existing.get(slug) ?? 0) + 1);
      }
      return candidates
        .filter((item: Any) => {
          const slug = item.slug ?? sluggify(item.name);
          if (item.isOfType('feat')) return (existing.get(slug) ?? 0) < item.maxTakable;
          if (item.isOfType('heritage')) return !actor.itemTypes.heritage.some((heritage: Any) => (heritage.slug ?? sluggify(heritage.name)) === slug);
          return true;
        })
        .map((item: Any) => ({ value: choices.slugsAsValues ? (item.slug ?? sluggify(item.name)) : item.uuid, label: item.name, img: item.img }));
    } catch (error) {
      Hooks.onError('ChoiceSet.queryCompendium', error);
      return original.call(this, choices, actorRollOptions, tempItems);
    }
  };
}

/** Разновидности «Ордена листвы», у которых в данных PF2e предикаты ссылаются на leaf-order вместо своего slug. */
const LEAF_ORDER_VARIANTS = new Set(['cultivation-order', 'spore-order']);

/** Проверяет, брошен ли предмет на землю (сам или его контейнер-родитель). */
function isItemDropped(item: Any): boolean {
  let cur = item;
  let guard = 0;
  while (cur && guard++ < 10) {
    if (cur.system?.equipped?.carryType === 'dropped') return true;
    cur = cur.container ?? null;
  }
  return false;
}

/** Все 29 пар «продвинутых» классовых черт мультиклассов (ур. 6): slug -> { trait, extraFilter }. */
const ADVANCED_MULTICLASS_RULES: Record<string, { trait: string; extra?: Any[] }> = {
  'advanced-arcana': { trait: 'wizard' },
  'advanced-blood-potency': { trait: 'sorcerer' },
  'advanced-breakthrough': { trait: 'inventor' },
  'advanced-concoction': { trait: 'alchemist' },
  'advanced-death-dealing': { trait: 'necromancer' },
  'advanced-deduction': { trait: 'investigator' },
  'advanced-defender': { trait: 'guardian' },
  'advanced-devotion': { trait: 'champion' },
  'advanced-dogma': { trait: 'cleric' },
  'advanced-field-training': { trait: 'commander' },
  'advanced-flair': { trait: 'swashbuckler' },
  'advanced-fury': { trait: 'barbarian' },
  'advanced-glory': { trait: 'exemplar' },
  'advanced-hunters-trick': { trait: 'ranger' },
  'advanced-kata': { trait: 'monk' },
  'advanced-maneuver': { trait: 'fighter' },
  'advanced-martial-magic': { trait: 'magus' },
  'advanced-muses-whispers': { trait: 'bard' },
  'advanced-mysteries': { trait: 'oracle' },
  'advanced-rune-magic': { trait: 'runesmith' },
  'advanced-shooting': { trait: 'gunslinger' },
  'advanced-synergy': { trait: 'summoner', extra: [{ not: 'item:trait:tandem' }] },
  'advanced-thaumaturgy': { trait: 'thaumaturge' },
  'advanced-thoughtform': { trait: 'psychic' },
  'advanced-trickery': { trait: 'rogue' },
  'advanced-wilding': { trait: 'druid' },
  'advanced-witchcraft': { trait: 'witch' },
  'animists-power': { trait: 'animist' },
  'advanced-element-control': { trait: 'kineticist', extra: [{ or: ['item:trait:impulse', 'item:trait:kineticist'] }] },
};

/** Недостающие правила навыков и знаний у посвящений (Блок А3). */
const DEDICATION_SKILL_FIXES: Record<string, Any[]> = {
  'butterfly-blade-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.deception.rank', value: 'ternary(gte(@actor.system.skills.deception.rank,1),2,1)' },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.stealth.rank', value: 'ternary(gte(@actor.system.skills.stealth.rank,1),2,1)' },
  ],
  'ghost-hunter-dedication': [
    { key: 'ChoiceSet', flag: 'ghostHunterLore', adjustName: false, prompt: 'PF2E.SpecificRule.Prompt.Skill', choices: [{ label: 'Знание духов', value: 'spirit-lore' }, { label: 'Знание призраков', value: 'haunt-lore' }] },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.{item|flags.system.rulesSelections.ghostHunterLore}.rank', value: 1 },
  ],
  'gladiator-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.gladiatorial-lore.rank', value: 1 },
  ],
  'kitharodian-actor-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.society.rank', value: 1 },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.theater-lore.rank', value: 1 },
  ],
  'living-monolith-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.ancient-osirion-lore.rank', value: 1 },
  ],
  'magaambyan-attendant-dedication': [
    { key: 'ChoiceSet', flag: 'magaambyanSkill', adjustName: false, prompt: 'PF2E.SpecificRule.Prompt.Skill', choices: [{ label: 'PF2E.Skill.Arcana', value: 'arcana' }, { label: 'PF2E.Skill.Nature', value: 'nature' }] },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.{item|flags.system.rulesSelections.magaambyanSkill}.rank', value: 1 },
  ],
  'nantambu-chime-ringer-dedication': [
    { key: 'ChoiceSet', flag: 'chimeRingerSkill', adjustName: false, prompt: 'PF2E.SpecificRule.Prompt.Skill', choices: [{ label: 'PF2E.Skill.Arcana', value: 'arcana' }, { label: 'PF2E.Skill.Occultism', value: 'occultism' }] },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.{item|flags.system.rulesSelections.chimeRingerSkill}.rank', value: 1 },
  ],
  'oatia-skysage-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.astronomy-lore.rank', value: 1 },
  ],
  'pathfinder-agent-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.pathfinder-society-lore.rank', value: 1 },
  ],
  'rose-warden-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.deception.rank', value: 1 },
  ],
  'stonebound-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.plane-of-earth-lore.rank', value: 1 },
  ],
  'turpin-rowe-lumberjack-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.milling-lore.rank', value: 1 },
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.forest-lore.rank', value: 1 },
  ],
  'commander-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.warfare-lore.rank', value: 1 },
  ],
  'psychic-dedication': [
    { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.resources.focus.max', value: 1 },
  ],
};

/**
 * Точечные правки правил PF2e в памяти:
 * 1. «Орден культивации» и «Орден спор» — исправление предиката «Исследователь орденов».
 * 2. Брошенные предметы (carryType === 'dropped') и содержимое брошенного рюкзака весят 0.
 * 3. Ловушки с уязвимостью/сопротивлением к жизненности или пустоте (напр. «Древо Кугапти») не блокируют их
 *    автоматическим «иммунитетом объекта».
 * 4. Заклинания вроде «Позитивной настройки» (traits: healing + vitality + спасбросок) с untyped-исцелением
 *    получают тип урона «жизненность».
 * 5. Все 29 «Продвинутых» черт мультиклассов (ур. 6) получают ChoiceSet + GrantItem до floor(уровень / 2).
 * 6. Фиксы `officers-education` (.rank), `dragon-instinct` (не добавлять физический урон как action trait),
 *    `skilled-human`/`ancient-ash`/`skill-mastery` (ограничение по рангу и уровню) и 13 посвящений с недостающими навыками/знаниями.
 */
export function installRuleFixes(): void {
  const Feat = G.CONFIG?.PF2E?.Item?.documentClasses?.feat;
  const Heritage = G.CONFIG?.PF2E?.Item?.documentClasses?.heritage;
  // 5 & 6e. Инъекция правил в _source.system.rules ДО создания (чтобы ChoiceSet.preCreate видел matching ruleSource по индексу!).
  const injectSourceRules = (item: Any): void => {
    const slug = String(item?.slug ?? item?.system?.slug ?? '');
    const srcRules: Any[] | undefined = Array.isArray(item?._source?.system?.rules) ? item._source.system.rules : undefined;
    const sysRules: Any[] | undefined = Array.isArray(item?.system?.rules) ? item.system.rules : undefined;
    const targetArr = srcRules ?? sysRules;
    if (!targetArr) return;

    const adv = ADVANCED_MULTICLASS_RULES[slug];
    const itemTraits: string[] = Array.isArray(item?.system?.traits?.value)
      ? item.system.traits.value
      : Array.isArray(item?._source?.system?.traits?.value)
        ? item._source.system.traits.value
        : [];
    const itemCat = String(item?.system?.category ?? item?._source?.system?.category ?? '');
    const isArchetypeClassFeat = itemCat === 'class' && itemTraits.includes('archetype');
    if (adv && isArchetypeClassFeat && !targetArr.some((r: Any) => r?.key === 'ChoiceSet' && r?.flag === 'advancedFeat')) {
      const actorLevel = Math.max(1, Number(item.actor?.level ?? 6) || 6);
      const maxFeatLevel = Math.max(1, Math.floor(actorLevel / 2));
      const added = [
        {
          key: 'ChoiceSet',
          flag: 'advancedFeat',
          adjustName: false,
          prompt: 'PF2E.SpecificRule.Prompt.Feat',
          choices: {
            itemType: 'feat',
            filter: [
              'item:category:class',
              `item:trait:${adv.trait}`,
              { lte: ['item:level', maxFeatLevel] },
              ...(adv.extra ?? []),
            ],
          },
        },
        { key: 'GrantItem', uuid: '{item|flags.system.rulesSelections.advancedFeat}' },
      ];
      if (srcRules) srcRules.push(...structuredClone(added));
      if (sysRules && sysRules !== srcRules) sysRules.push(...structuredClone(added));
    }

    const dedFix = DEDICATION_SKILL_FIXES[slug];
    if (dedFix && !targetArr.some((r: Any) => r?.__lodgeDedFix)) {
      for (const extra of dedFix) {
        const path = extra.path;
        if (path && targetArr.some((r: Any) => r?.key === 'ActiveEffectLike' && r.path === path)) continue;
        const copy = { ...structuredClone(extra), __lodgeDedFix: true };
        if (srcRules) srcRules.push(structuredClone(copy));
        if (sysRules && sysRules !== srcRules) sysRules.push(structuredClone(copy));
      }
    }
  };

  if (Feat?.prototype && typeof Feat.prototype.prepareRuleElements === 'function' && !(Feat.prototype.prepareRuleElements as Any).__lodgeRuleFixes) {
    const original = Feat.prototype.prepareRuleElements;
    const wrapped = function (this: Any, ...args: Any[]): Any {
      const slug = String(this.slug ?? this.system?.slug ?? '');
      injectSourceRules(this);
      const rules: Any[] = Array.isArray(this.system?.rules) ? this.system.rules : [];
      if (LEAF_ORDER_VARIANTS.has(slug) && rules.length) {
        const ownOption = `feat:order-explorer:${slug}`;
        for (const rule of rules) {
          if (!rule || !Array.isArray(rule.predicate)) continue;
          if (rule.key === 'ActiveEffectLike') {
            const hasLeafNot = rule.predicate.some((p: Any) => p && typeof p === 'object' && p.not === 'feat:order-explorer:leaf-order');
            const hasOwnNot = rule.predicate.some((p: Any) => p && typeof p === 'object' && p.not === ownOption);
            if (hasLeafNot && !hasOwnNot) rule.predicate.push({ not: ownOption });
          } else if (rule.key === 'GrantItem') {
            for (const p of rule.predicate) {
              if (p && typeof p === 'object' && Array.isArray(p.or) && p.or.includes('feat:order-explorer:leaf-order') && !p.or.includes(ownOption)) {
                p.or.push(ownOption);
              }
            }
          }
        }
      }

      // 6a. Опечатка PF2e в officers-education: первый ActiveEffectLike без `.rank`.
      if (slug === 'officers-education' && rules.length) {
        for (const rule of rules) {
          if (rule?.key === 'ActiveEffectLike' && rule.path === 'system.skills.{item|flags.system.rulesSelections.firstTrainedSkill}') {
            rule.path = 'system.skills.{item|flags.system.rulesSelections.firstTrainedSkill}.rank';
          }
        }
      }

      // 6b. dragon-instinct: не добавлять физические типы урона (bludgeoning/piercing/slashing) в traits действия rage.
      if (slug === 'dragon-instinct' && rules.length) {
        const curDt = String(
          this.flags?.pf2e?.rulesSelections?.dragon?.damageType ??
          this.flags?.system?.rulesSelections?.dragon?.damageType ??
          this.actor?.flags?.pf2e?.barbarian?.instinct?.dragon?.damageType ??
          this.actor?.flags?.system?.barbarian?.instinct?.dragon?.damageType ??
          '',
        );
        for (const rule of rules) {
          if (rule?.key === 'ItemAlteration' && rule.property === 'traits' && String(rule.value ?? '').includes('damageType')) {
            if (['bludgeoning', 'piercing', 'slashing'].includes(curDt)) {
              rule.ignored = true;
            }
          }
        }
      }

      // 6c. skill-mastery: строгие ранги (=2 для мастера, =1 для эксперта) и лимит уровня на бонусную черту навыка.
      if (slug === 'skill-mastery' && rules.length) {
        const actorLevel = Math.max(1, Number(this.actor?.level ?? 8) || 8);
        for (const rule of rules) {
          if (rule?.key !== 'ChoiceSet') continue;
          if (rule.flag === 'skillMaster' && rule.choices) {
            rule.choices.predicate = ['skill:{choice|value}:rank:2'];
          } else if (rule.flag === 'skillExpert' && rule.choices) {
            rule.choices.predicate = ['skill:{choice|value}:rank:1'];
          } else if (rule.flag === 'skillMastery' && rule.choices && Array.isArray(rule.choices.filter)) {
            if (!rule.choices.filter.some((f: Any) => f && typeof f === 'object' && Array.isArray(f.lte) && f.lte[0] === 'item:level')) {
              rule.choices.filter = [...rule.choices.filter, { lte: ['item:level', actorLevel] }];
            }
          }
        }
      }

      // 6d. mortal-possibility: только Мастер (ровно ранг 3), а не уже-Легендарный.
      if (slug === 'mortal-possibility' && rules.length) {
        for (const rule of rules) {
          if (rule?.key === 'ChoiceSet' && rule.flag === 'mortalPossibility' && rule.choices) {
            rule.choices.predicate = ['skill:{choice|value}:rank:3'];
          }
        }
      }

      return original.apply(this, args);
    };
    (wrapped as Any).__lodgeRuleFixes = true;
    Feat.prototype.prepareRuleElements = wrapped;
  }

  // 6f. Наследия skilled-human и ancient-ash: ограничиваем выбор необученными навыками (rank: 0).
  if (Heritage?.prototype && typeof Heritage.prototype.prepareRuleElements === 'function' && !(Heritage.prototype.prepareRuleElements as Any).__lodgeHeritageFix) {
    const origH = Heritage.prototype.prepareRuleElements;
    const wrappedH = function (this: Any, ...args: Any[]): Any {
      const slug = String(this.slug ?? this.system?.slug ?? '');
      if ((slug === 'skilled-human' || slug === 'ancient-ash') && Array.isArray(this.system?.rules)) {
        for (const rule of this.system.rules) {
          if (rule?.key === 'ChoiceSet' && rule.choices?.config === 'skills' && !rule.choices.predicate) {
            rule.choices.predicate = ['skill:{choice|value}:rank:0'];
          }
        }
      }
      return origH.apply(this, args);
    };
    (wrappedH as Any).__lodgeHeritageFix = true;
    Heritage.prototype.prepareRuleElements = wrappedH;
  }

  // 6g. Запрет повторного выбора одного и того же навыка внутри одной черты (natural-skill, officers-education, skill-mastery).
  const ChoiceSet = G.game?.pf2e?.RuleElements?.builtin?.ChoiceSet;
  if (ChoiceSet?.prototype && typeof ChoiceSet.prototype.inflateChoices === 'function' && !(ChoiceSet.prototype.inflateChoices as Any).__lodgeNoDupSkill) {
    const origInflate = ChoiceSet.prototype.inflateChoices;
    const wrappedInflate = async function (this: Any, rollOptions: string[], tempItems: Any[]): Promise<Any[]> {
      const out: Any[] = await origInflate.call(this, rollOptions, tempItems);
      try {
        if (this.choices?.config === 'skills' && this.item && Array.isArray(this.item.rules)) {
          const picked = new Set<string>();
          const myFlag = this.flag;
          for (const r of this.item.rules) {
            if (!r || r.key !== 'ChoiceSet' || r === this || (myFlag && r.flag === myFlag)) continue;
            if (typeof r.selection === 'string' && r.selection) picked.add(r.selection);
          }
          const sels = this.item.flags?.pf2e?.rulesSelections ?? this.item.flags?.system?.rulesSelections;
          if (sels && typeof sels === 'object') {
            for (const [k, v] of Object.entries(sels)) {
              if (k !== myFlag && typeof v === 'string' && v) picked.add(v);
            }
          }
          if (picked.size > 0) {
            const filtered = out.filter((c: Any) => {
              const val = typeof c?.value === 'string' ? c.value : c?.value?.value;
              return !(typeof val === 'string' && picked.has(val));
            });
            if (filtered.length > 0) return filtered;
          }
        }
      } catch {
        // leave original choices if inspection fails
      }
      return out;
    };
    (wrappedInflate as Any).__lodgeNoDupSkill = true;
    ChoiceSet.prototype.inflateChoices = wrappedInflate;
  }

  // 2. Брошенные предметы весят 0: перехватываем InventoryBulk.computeTotalBulk при первой подготовке актёра.
  const ActorBase = G.CONFIG?.Actor?.documentClass;
  if (ActorBase?.prototype && typeof ActorBase.prototype.prepareEmbeddedDocuments === 'function' && !(ActorBase.prototype.prepareEmbeddedDocuments as Any).__lodgeDroppedBulkFix) {
    const origPrepareEmbedded = ActorBase.prototype.prepareEmbeddedDocuments;
    const wrappedPrepareEmbedded = function (this: Any, ...args: Any[]): Any {
      const res = origPrepareEmbedded.apply(this, args);
      const BulkCls = this.inventory?.bulk?.constructor;
      if (BulkCls && typeof BulkCls.computeTotalBulk === 'function' && !BulkCls.computeTotalBulk.__lodgeDroppedBulkFix) {
        const origCompute = BulkCls.computeTotalBulk;
        const patchedCompute = function (this: Any, items: Any[], actor?: Any): Any {
          const carried = Array.isArray(items) ? items.filter((it) => !isItemDropped(it)) : items;
          return origCompute.call(this, carried, actor);
        };
        (patchedCompute as Any).__lodgeDroppedBulkFix = true;
        BulkCls.computeTotalBulk = patchedCompute;
      }
      return res;
    };
    (wrappedPrepareEmbedded as Any).__lodgeDroppedBulkFix = true;
    ActorBase.prototype.prepareEmbeddedDocuments = wrappedPrepareEmbedded;
  }

  // 3. Ловушки с уязвимостью/сопротивлением к жизненности или пустоте: добавляем исключение в object-immunities.
  const Hazard = G.CONFIG?.PF2E?.Actor?.documentClasses?.hazard;
  if (Hazard?.prototype && typeof Hazard.prototype.prepareData === 'function' && !(Hazard.prototype.prepareData as Any).__lodgeHazardIwrFix) {
    const origHazardPrepare = Hazard.prototype.prepareData;
    const wrappedHazardPrepare = function (this: Any, ...args: Any[]): Any {
      const res = origHazardPrepare.apply(this, args);
      const attrs = this.system?.attributes;
      const objImm = attrs?.immunities?.find?.((imm: Any) => imm?.type === 'object-immunities');
      if (objImm && Array.isArray(objImm.exceptions)) {
        const wrTypes = new Set<string>([
          ...(attrs.weaknesses ?? []).map((w: Any) => String(w?.type ?? '')),
          ...(attrs.resistances ?? []).map((r: Any) => String(r?.type ?? '')),
        ]);
        for (const t of ['vitality', 'void']) {
          if (wrTypes.has(t) && !objImm.exceptions.includes(t)) {
            objImm.exceptions.push(t);
          }
        }
      }
      return res;
    };
    (wrappedHazardPrepare as Any).__lodgeHazardIwrFix = true;
    Hazard.prototype.prepareData = wrappedHazardPrepare;
  }

  // 4. «Позитивная настройка» и аналогичные заклинания (healing + vitality): тип урона — vitality.
  const Spell = G.CONFIG?.PF2E?.Item?.documentClasses?.spell;
  if (Spell?.prototype && typeof Spell.prototype.prepareBaseData === 'function' && !(Spell.prototype.prepareBaseData as Any).__lodgeVitalitySpellFix) {
    const origSpellPrepare = Spell.prototype.prepareBaseData;
    const wrappedSpellPrepare = function (this: Any, ...args: Any[]): Any {
      const res = origSpellPrepare.apply(this, args);
      const slug = String(this.slug ?? this.system?.slug ?? '');
      const traits: string[] = Array.isArray(this.system?.traits?.value) ? this.system.traits.value : [];
      const hasSave = Boolean(this.system?.defense?.save?.statistic || this.system?.save?.value);
      if ((slug === 'positive-attunement' || (hasSave && traits.includes('vitality') && traits.includes('healing'))) && this.system?.damage) {
        for (const entry of Object.values(this.system.damage) as Any[]) {
          if (!entry || entry.type !== 'untyped') continue;
          const hasHealing = entry.kinds instanceof Set ? entry.kinds.has('healing') : Array.isArray(entry.kinds) && entry.kinds.includes('healing');
          if (!hasHealing) continue;
          entry.type = 'vitality';
          if (entry.kinds instanceof Set) entry.kinds.add('damage');
          else if (Array.isArray(entry.kinds) && !entry.kinds.includes('damage')) entry.kinds.push('damage');
        }
      }
      return res;
    };
    (wrappedSpellPrepare as Any).__lodgeVitalitySpellFix = true;
    Spell.prototype.prepareBaseData = wrappedSpellPrepare;
  }
}
