/**
 * Критическая специализация оружия (PF2e Remaster):
 * - определение, активна ли критспека у атакующего для данного оружия и цели;
 * - понятное русское описание для всех групп оружия (включая нож, дротик, арбалет, клевец, снайперское);
 * - автоматическое применение эффекта при критическом попадании (спасбросок против КС класса, состояния,
 *   продолжительный урон) с поддержкой полной отмены через UndoRecord.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { levelDc } from './view.ts';
import { isHuntedPreyTarget, plain, unlink, type Outcome } from './rolls.ts';
import { activeExploitTargetId } from './special-classes.ts';

type Any = any;
const G = globalThis as Any;
const loc = (key: Any, data?: Any): string =>
  typeof key !== 'string' ? String(key ?? '') : data ? G.game.i18n.format(key, data) : G.game.i18n.localize(key);

export type SaveStat = 'fortitude' | 'reflex' | 'will';

export interface CritSpecSaveResult {
  statistic: SaveStat;
  label: string;
  dc: number;
  total: number;
  die: number | null;
  modifier: number;
  outcome: Outcome;
  outcomeLabel: string;
}

export interface CritSpecExecution {
  targetId: string;
  targetName: string;
  applied: boolean;
  summary: string;
  save?: CritSpecSaveResult | null;
}

export interface CritSpecInfo {
  group: string;
  groupLabel: string;
  description: string;
  /** Автоматически накладывается ли эффект при крит. попадании (принудительное перемещение и доп. урон — нет). */
  automated: boolean;
  /** Запасные данные для исполнения эффекта движком. */
  potency?: number;
  alternate?: boolean;
  /** Если эффект требует спасброска цели против КС класса атакующего. */
  save?: { statistic: SaveStat; label: string; dc: number } | null;
  /** Усилено руной «Мучающая». */
  grievous?: boolean;
  /** Результат автоматического применения на цели (появляется после крит. попадания). */
  execution?: CritSpecExecution | null;
}

type TimedSpec = { value: number; unit: 'rounds' | 'minutes'; expiry: 'turn-start' | 'turn-end'; label: string };

type AutomationRule =
  | {
      kind: 'save-condition';
      save: SaveStat;
      condition: string;
      value: number | null;
      duration: TimedSpec | null;
      traitImmunity?: string;
    }
  | {
      kind: 'condition';
      condition: string;
      value: number | null;
      duration: TimedSpec | null;
    }
  | {
      kind: 'persistent';
      die: string;
      damageType: string;
      addPotency: boolean;
    };

const SAVE_LABELS: Record<SaveStat, string> = {
  fortitude: 'Стойкость',
  reflex: 'Рефлекс',
  will: 'Воля',
};

const GROUP_LABELS_FALLBACK: Record<string, string> = {
  axe: 'Топор',
  bomb: 'Бомба',
  bow: 'Лук',
  brawling: 'Драка',
  club: 'Дубинка',
  corrosive: 'Коррозионное',
  crossbow: 'Арбалет',
  cryo: 'Криогенное',
  dart: 'Дротик',
  firearm: 'Огнестрельное',
  flail: 'Цеп',
  flame: 'Пламенное',
  grenade: 'Граната',
  hammer: 'Молот',
  knife: 'Нож',
  laser: 'Лазерное',
  mental: 'Ментальное',
  pick: 'Клевец',
  plasma: 'Плазменное',
  poison: 'Ядовитое',
  polearm: 'Древковое',
  projectile: 'Кинетическое',
  shield: 'Щит',
  shock: 'Шоковое',
  sling: 'Праща',
  sniper: 'Снайперское',
  sonic: 'Звуковое',
  spear: 'Копьё',
  sword: 'Меч',
};

const DAMAGE_TYPE_GENITIVE: Record<string, string> = {
  bleed: 'кровотечением',
  fire: 'огнём',
  acid: 'кислотой',
  electricity: 'электричеством',
  cold: 'холодом',
  poison: 'ядом',
  sonic: 'звуком',
  mental: 'ментальным уроном',
};

const START_NEXT_TURN: TimedSpec = { value: 1, unit: 'rounds', expiry: 'turn-start', label: 'до начала следующего хода' };
const END_NEXT_TURN: TimedSpec = { value: 1, unit: 'rounds', expiry: 'turn-end', label: 'до конца следующего хода' };
const ONE_MINUTE: TimedSpec = { value: 1, unit: 'minutes', expiry: 'turn-start', label: 'на 1 минуту' };

const AUTOMATION_RULES: Record<string, AutomationRule> = {
  // Спасбросок против КС класса (PF2e Remaster)
  flail: { kind: 'save-condition', save: 'reflex', condition: 'prone', value: null, duration: null },
  hammer: { kind: 'save-condition', save: 'fortitude', condition: 'prone', value: null, duration: null },
  firearm: { kind: 'save-condition', save: 'fortitude', condition: 'stunned', value: 1, duration: null },
  sling: { kind: 'save-condition', save: 'fortitude', condition: 'stunned', value: 1, duration: null },
  shock: { kind: 'save-condition', save: 'fortitude', condition: 'stunned', value: 1, duration: START_NEXT_TURN },
  brawling: { kind: 'save-condition', save: 'fortitude', condition: 'slowed', value: 1, duration: END_NEXT_TURN },
  projectile: { kind: 'save-condition', save: 'fortitude', condition: 'slowed', value: 1, duration: START_NEXT_TURN },
  laser: { kind: 'save-condition', save: 'fortitude', condition: 'dazzled', value: null, duration: START_NEXT_TURN },
  mental: { kind: 'save-condition', save: 'will', condition: 'stupefied', value: 1, duration: START_NEXT_TURN, traitImmunity: 'mental' },
  poison: { kind: 'save-condition', save: 'fortitude', condition: 'sickened', value: 1, duration: START_NEXT_TURN, traitImmunity: 'poison' },
  sonic: { kind: 'save-condition', save: 'fortitude', condition: 'deafened', value: null, duration: ONE_MINUTE, traitImmunity: 'sonic' },
  // Безусловные состояния
  sword: { kind: 'condition', condition: 'off-guard', value: null, duration: START_NEXT_TURN },
  spear: { kind: 'condition', condition: 'clumsy', value: 1, duration: START_NEXT_TURN },
  cryo: { kind: 'condition', condition: 'clumsy', value: 1, duration: START_NEXT_TURN },
  bow: { kind: 'condition', condition: 'immobilized', value: null, duration: null },
  // Продолжительный урон
  knife: { kind: 'persistent', die: '1d6', damageType: 'bleed', addPotency: true },
  dart: { kind: 'persistent', die: '1d6', damageType: 'bleed', addPotency: true },
  crossbow: { kind: 'persistent', die: '1d8', damageType: 'bleed', addPotency: true },
  flame: { kind: 'persistent', die: '1d6', damageType: 'fire', addPotency: true },
  corrosive: { kind: 'persistent', die: '1d6', damageType: 'acid', addPotency: true },
  plasma: { kind: 'persistent', die: '1d6', damageType: 'electricity', addPotency: true },
};

/** КС класса атакующего (для спасбросков критспециализации). */
export function resolveClassDc(actor: Any): number {
  const direct = Number(actor?.classDC?.dc?.value);
  if (Number.isFinite(direct) && direct > 0) return Math.trunc(direct);
  const allDcs = actor?.classDCs;
  if (allDcs && typeof allDcs === 'object') {
    let best = 0;
    for (const stat of Object.values(allDcs) as Any[]) {
      const val = Number(stat?.dc?.value ?? stat?.value);
      if (Number.isFinite(val) && val > best) best = Math.trunc(val);
    }
    if (best > 0) return best;
  }
  const byStat = Number(actor?.getStatistic?.('class-dc')?.dc?.value);
  if (Number.isFinite(byStat) && byStat > 0) return Math.trunc(byStat);
  const sysVal = Number(actor?.system?.attributes?.classDC?.value);
  if (Number.isFinite(sysVal) && sysVal > 0) return Math.trunc(sysVal);
  const lvl = Number(actor?.level ?? actor?.system?.details?.level?.value ?? 1) || 1;
  return levelDc(lvl);
}

function groupLabelOf(group: string): string {
  if (!group) return 'Оружие';
  const key = `PF2E.WeaponGroup${group[0]!.toUpperCase()}${group.slice(1)}`;
  const localized = loc(key);
  if (localized && localized !== key) return localized;
  return GROUP_LABELS_FALLBACK[group] ?? group;
}

function potencyOf(weapon: Any): number {
  if (!weapon) return 0;
  if (weapon.isOfType?.('melee')) {
    return Math.max(0, Math.trunc(Number(weapon.linkedWeapon?.system?.runes?.potency ?? 0) || 0));
  }
  const flagBonus = Number(weapon.flags?.pf2e?.attackItemBonus ?? 0) || 0;
  const runePotency = Number(weapon.system?.runes?.potency ?? 0) || 0;
  return Math.max(0, Math.trunc(Math.max(flagBonus, runePotency)));
}

function cleanCritSpecText(raw: string, potency: number): string {
  let text = raw.replace(/@item\.system\.runes\.potency/g, String(potency));
  // Аккуратно превращаем @Damage[(1d6 + 1)[persistent,acid]] в читаемый русский текст.
  text = text.replace(/@Damage\[\(([^[\]]+)\)\[persistent,([a-z-]+)\]\]/gi, (_m, expr: string, type: string) => {
    const cleanExpr = expr.replace(/\s*\+\s*0\b/g, '').trim();
    const typeName = DAMAGE_TYPE_GENITIVE[type.toLowerCase()] ?? type;
    return `${cleanExpr} продолжительного урона ${typeName}`;
  });
  text = text.replace(/@Damage\[([^[\]]+)\[persistent,([a-z-]+)\]\]/gi, (_m, expr: string, type: string) => {
    const cleanExpr = expr.replace(/\s*\+\s*0\b/g, '').trim();
    const typeName = DAMAGE_TYPE_GENITIVE[type.toLowerCase()] ?? type;
    return `${cleanExpr} продолжительного урона ${typeName}`;
  });
  return unlink(plain(text));
}

function hasGrievous(weapon: Any): boolean {
  const src = weapon?.isOfType?.('melee') ? weapon.linkedWeapon : weapon;
  return Boolean(src?.system?.runes?.property?.includes('grievous'));
}

function buildDescription(group: string, weapon: Any, potency: number, effects: Any[], isAlternate: boolean): string {
  const grievous = hasGrievous(weapon);
  if (isAlternate) {
    const note = effects.find((e) => e && typeof e.text === 'string' && e.text.trim().length > 0);
    if (note) return cleanCritSpecText(loc(note.text), potency);
  }
  const diceCount = Math.max(1, Math.trunc(Number(weapon?.baseDamage?.dice ?? weapon?.system?.damage?.dice ?? 1) || 1));
  if (group === 'knife' || group === 'dart') {
    const die = grievous && group === 'dart' ? '2d6' : '1d6';
    const formula = potency > 0 ? `${die} + ${potency}` : die;
    const extra = grievous && group === 'knife' ? ' Также −5 футов статуса к скорости, пока длится кровотечение.' : '';
    return `Цель получает ${formula} продолжительного урона кровотечением${potency > 0 ? ` (с учётом бонуса предмета +${potency})` : ''}.${extra}`;
  }
  if (group === 'crossbow') {
    const formula = potency > 0 ? `1d8 + ${potency}` : '1d8';
    const extra = grievous ? ' При нахождении рядом с поверхностью цель также пригвождена к ней (Обездвижена).' : '';
    return `Цель получает ${formula} продолжительного урона кровотечением${potency > 0 ? ` (с учётом бонуса предмета +${potency})` : ''}.${extra}`;
  }
  if (group === 'pick' || group === 'sniper') {
    const perDie = grievous && group === 'pick' ? 4 : 2;
    const extra = perDie * diceCount;
    return `Оружие наносит дополнительно +${extra} урона (+${perDie} за каждую кость урона оружия; уже добавлено в критический урон).`;
  }
  const note = effects.find((e) => e && typeof e.text === 'string' && e.text.trim().length > 0);
  const rawKey = note?.text ?? (group ? `PF2E.Item.Weapon.CriticalSpecialization.${group}` : '');
  const baseText = rawKey && loc(rawKey) !== rawKey ? cleanCritSpecText(loc(rawKey), potency) : 'Срабатывает эффект критической специализации оружия.';
  if (!grievous) return baseText;
  const gNotes: Record<string, string> = {
    axe: 'Мучающая: можно задеть третью подходящую цель.',
    bow: 'Мучающая: КС Атлетики для извлечения стрелы — 20.',
    brawling: 'Мучающая: цель получает −4 обстоятельства к спасброску.',
    club: 'Мучающая: можно оттолкнуть цель на расстояние до 15 футов.',
    firearm: 'Мучающая: цель получает −4 обстоятельства к спасброску.',
    flail: 'Мучающая: переместите цель на 5 футов (не от себя).',
    hammer: 'Мучающая: можно оттолкнуть цель на 5 футов от себя.',
    polearm: 'Мучающая: переместите цель на расстояние до 10 футов.',
    shield: 'Мучающая: можно оттолкнуть цель на расстояние до 10 футов.',
    sling: 'Мучающая: при провале цель также получает −10 футов статуса к скорости на 1 раунд.',
    spear: 'Мучающая: Неуклюжесть 1 длится 2 раунда.',
    sword: 'Мучающая: цель Врасплох до конца вашего следующего хода.',
  };
  return gNotes[group] ? `${baseText} ${gNotes[group]}` : baseText;
}

function collectRollOptions(actor: Any, weapon: Any, target: Any, contextOptions?: Iterable<string> | null): Set<string> {
  const options = new Set<string>();
  if (contextOptions) {
    for (const opt of contextOptions) {
      if (typeof opt === 'string' && opt) options.add(opt);
    }
  }
  const domains = ['all', 'damage-roll', 'strike-damage', 'attack-roll', 'strike-attack-roll'];
  for (const opt of actor?.getRollOptions?.(domains) ?? []) options.add(opt);
  for (const opt of weapon?.getRollOptions?.('item') ?? []) options.add(opt);
  if (weapon) {
    options.add(weapon.isMelee ? 'melee' : 'ranged');
    for (const t of weapon.system?.traits?.value ?? []) options.add(String(t));
  }
  // Добавляем item:proficiency:rank:N, если он ещё не попал через contextOptions (например, в превью).
  const hasRankOpt = [...options].some((o) => o.startsWith('item:proficiency:rank:'));
  if (!hasRankOpt && weapon && actor) {
    const strikes: Any[] = actor.system?.actions ?? [];
    const matched = strikes.find((s) => s.item?.id === weapon.id);
    let rank: number | null = null;
    if (Array.isArray(matched?.options)) {
      for (const o of matched.options) {
        if (typeof o === 'string') options.add(o);
      }
    }
    const profMod = (matched?.modifiers ?? []).find((m: Any) => m?.type === 'proficiency');
    if (typeof profMod?.rank === 'number') {
      rank = profMod.rank;
    } else if (typeof matched?.item?.proficiencyRank === 'number') {
      rank = matched.item.proficiencyRank;
    } else {
      const cat = String(weapon.category ?? weapon.system?.category ?? '');
      const catRank = actor.system?.proficiencies?.attacks?.[cat]?.rank;
      if (typeof catRank === 'number') rank = catRank;
    }
    if (rank !== null) {
      options.add(`item:proficiency:rank:${rank}`);
    }
  }
  if (target) {
    for (const opt of target.getSelfRollOptions?.('target') ?? []) options.add(opt);
    if (isHuntedPreyTarget(actor, target) || actor?.flags?.lodge?.manualPrecision === 'on') {
      options.add('target:mark:hunted-prey');
      options.add('targer:mark:hunted-prey');
    }
    if (activeExploitTargetId(actor) === target.id) {
      options.add('target:mark:exploit-vulnerability');
    }
    if (isHuntedPreyTarget(target, actor)) {
      options.add('origin:mark:hunted-prey');
    }
  }
  return options;
}

/**
 * Определяет активную критическую специализацию для удара оружием.
 * Возвращает null, если у актёра нет критической специализации для этого оружия/цели.
 */
export function detectCriticalSpecialization(
  actor: Any,
  weapon: Any,
  target: Any = null,
  contextOptions?: Iterable<string> | null,
): CritSpecInfo | null {
  if (!actor || !weapon) return null;
  const critSpecs = actor.synthetics?.criticalSpecializations;
  if (!critSpecs || (!critSpecs.standard?.length && !critSpecs.alternate?.length)) return null;

  const options = collectRollOptions(actor, weapon, target, contextOptions);
  const standard: Any[] | null = critSpecs.standard.reduceRight(
    (result: Any, cs: Any) => result ?? cs?.(weapon, options),
    null,
  );
  if (!standard) return null;
  const alternate: Any[] | null = critSpecs.alternate.reduceRight(
    (result: Any, cs: Any) => result ?? cs?.(weapon, options),
    null,
  );
  const effects = alternate ?? standard;
  const isAlternate = Boolean(alternate);
  const group = String(weapon.group ?? weapon.system?.group ?? '').toLowerCase();
  if (!group && !effects.length) return null;

  const potency = potencyOf(weapon);
  const grievous = hasGrievous(weapon);
  const description = buildDescription(group, weapon, potency, effects, isAlternate);
  const rule = !isAlternate ? (AUTOMATION_RULES[group] ?? null) : null;
  const saveDcBonus = grievous && (group === 'brawling' || group === 'firearm') ? 4 : 0;
  const save =
    rule?.kind === 'save-condition'
      ? { statistic: rule.save, label: SAVE_LABELS[rule.save], dc: resolveClassDc(actor) + saveDcBonus }
      : null;

  return {
    group: group || 'custom',
    groupLabel: groupLabelOf(group),
    description,
    automated: Boolean(rule),
    potency,
    ...(isAlternate ? { alternate: true } : {}),
    ...(grievous ? { grievous: true } : {}),
    save,
  };
}

function isTargetImmuneToDamageType(target: Any, damageType: string): boolean {
  if (!target) return false;
  if (typeof target.isAffectedBy === 'function' && target.isAffectedBy(damageType) === false) return true;
  const immunities: Any[] = target.attributes?.immunities ?? [];
  return immunities.some((imm) => {
    const t = String(imm?.type ?? '');
    if (t === damageType) return true;
    if (t === 'object-immunities' && (damageType === 'bleed' || damageType === 'poison' || damageType === 'mental')) {
      return !(imm.exceptions ?? []).includes(damageType);
    }
    return false;
  });
}

function isTargetImmuneToCondition(target: Any, conditionSlug: string, traitImmunity?: string): boolean {
  if (!target) return false;
  if (typeof target.isImmuneTo === 'function' && target.isImmuneTo(conditionSlug)) return true;
  const immunities: Any[] = target.attributes?.immunities ?? [];
  return immunities.some((imm) => {
    const t = String(imm?.type ?? '');
    if (t === conditionSlug) return true;
    if (traitImmunity && t === traitImmunity) return true;
    if (t === 'object-immunities') return true;
    return false;
  });
}

function isTargetImmuneToCrit(target: Any): boolean {
  if (!target) return false;
  if (target.type === 'hazard') return true;
  const immunities: Any[] = target.attributes?.immunities ?? [];
  return immunities.some((imm) => String(imm?.type ?? '') === 'critical-hits');
}

function conditionName(slug: string, value: number | null): string {
  const base = G.game?.pf2e?.ConditionManager?.getCondition?.(slug);
  const name = base?.name ? String(base.name) : slug;
  return value !== null && base?.system?.value?.isValued ? `${name} ${value}` : name;
}

async function applyTimedCritSpecCondition(
  attacker: Any,
  target: Any,
  slug: string,
  value: number | null,
  duration: TimedSpec,
  groupLabel: string,
): Promise<void> {
  const base = G.game.pf2e.ConditionManager.getCondition(slug);
  if (!base) throw new Error(`Неизвестное состояние: ${slug}`);
  const conditionUuid = base._stats?.compendiumSource ?? base.sourceId ?? `Compendium.pf2e.conditionitems.Item.${base._id ?? base.id}`;
  const valued = Boolean(base.system?.value?.isValued);
  const val = valued ? Math.max(1, Math.trunc(value ?? 1)) : null;
  const rule: Any = { key: 'GrantItem', uuid: conditionUuid, onDeleteActions: { grantee: 'restrict' } };
  if (valued && val !== null) rule.alterations = [{ mode: 'override', property: 'badge-value', value: val }];

  const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
  const attackerCombatant = combat?.combatants?.find?.((c: Any) => c.actorId === attacker?.id) ?? null;
  const startInit =
    typeof attackerCombatant?.initiative === 'number'
      ? attackerCombatant.initiative
      : typeof combat?.combatant?.initiative === 'number'
        ? combat.combatant.initiative
        : null;

  const condLabel = valued && val !== null ? `${base.name} ${val}` : String(base.name);
  const source: Any = {
    type: 'effect',
    name: `${condLabel} (критспека: ${groupLabel})`,
    img: base.img || 'systems/pf2e/icons/default-icons/effect.svg',
    system: {
      description: { value: String(base.system?.description?.value ?? '') },
      rules: [rule],
      level: { value: 0 },
      duration: { value: duration.value, unit: duration.unit, expiry: duration.expiry, sustained: false },
      start: { value: G.game?.time?.worldTime ?? 0, initiative: startInit },
      context: attacker?.uuid ? { origin: { actor: attacker.uuid } } : null,
      tokenIcon: { show: true },
    },
    flags: { lodge: { critSpec: true } },
  };
  await target.createEmbeddedDocuments('Item', [source]);
}

/**
 * Автоматически применяет эффект критической специализации к цели.
 * Должна вызываться внутри Engine.#tracked(...) чтобы все изменения цели попали в UndoRecord.
 */
export async function executeCriticalSpecialization(
  attacker: Any,
  target: Any,
  info: CritSpecInfo,
  rollSave: (stat: SaveStat, dc: number, title: string) => Promise<CritSpecSaveResult | null>,
): Promise<CritSpecExecution> {
  const baseOut = { targetId: String(target.id), targetName: String(target.name) };
  if (info.alternate) {
    return { ...baseOut, applied: false, summary: 'Особый эффект — применяется вручную', save: null };
  }
  const rule = AUTOMATION_RULES[info.group];
  if (!rule) {
    return { ...baseOut, applied: false, summary: 'Применяется вручную (без автоматики)', save: null };
  }
  if (isTargetImmuneToCrit(target)) {
    return { ...baseOut, applied: false, summary: 'Цель невосприимчива к критическим попаданиям', save: null };
  }

  if (rule.kind === 'save-condition') {
    const condLabel = conditionName(rule.condition, rule.value);
    if (isTargetImmuneToCondition(target, rule.condition, rule.traitImmunity)) {
      return { ...baseOut, applied: false, summary: `Цель имеет иммунитет (${condLabel}) — эффект не сработал`, save: null };
    }
    const dc = info.save?.dc ?? resolveClassDc(attacker);
    const saveLabel = SAVE_LABELS[rule.save];
    const saveRes = await rollSave(rule.save, dc, `Критспека (${info.groupLabel}): спасбросок ${saveLabel}`);
    if (!saveRes) {
      return { ...baseOut, applied: false, summary: `У цели нет спасброска (${saveLabel})`, save: null };
    }
    const saveText = `${saveLabel}: ${saveRes.total} против КС ${saveRes.dc} (${saveRes.outcomeLabel})`;
    if (saveRes.outcome === 'success' || saveRes.outcome === 'criticalSuccess') {
      return { ...baseOut, applied: false, summary: `${saveText} — эффект не сработал`, save: saveRes };
    }
    if (rule.duration) {
      await applyTimedCritSpecCondition(attacker, target, rule.condition, rule.value, rule.duration, info.groupLabel);
    } else {
      const existing = target.getCondition?.(rule.condition) ?? null;
      const alreadyAtLeast = existing && (rule.value === null || (typeof existing.value === 'number' && existing.value >= rule.value));
      if (alreadyAtLeast) {
        return { ...baseOut, applied: false, summary: `${saveText} — «${condLabel}» уже действует`, save: saveRes };
      }
      await target.increaseCondition(rule.condition, rule.value ? { min: rule.value } : undefined);
    }
    const durSuffix = rule.duration ? ` (${rule.duration.label})` : '';
    let extraNote = '';
    if (info.grievous && info.group === 'sling') {
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: 'Мучающая праща (−10 фт скорости)',
        system: { slug: 'lodge-grievous-sling', duration: { value: 1, unit: 'rounds', expiry: 'turn-start', sustained: false },
          rules: [{ key: 'FlatModifier', selector: 'land-speed', type: 'status', value: -10 }] },
        flags: { lodge: { critSpec: true } },
      }]);
      extraNote = ' · −10 фт скорости (1 раунд)';
    }
    return { ...baseOut, applied: true, summary: `${saveText} → ${condLabel}${durSuffix}${extraNote}`, save: saveRes };
  }

  if (rule.kind === 'condition') {
    const condLabel = conditionName(rule.condition, rule.value);
    if (isTargetImmuneToCondition(target, rule.condition)) {
      return { ...baseOut, applied: false, summary: `Цель имеет иммунитет (${condLabel}) — эффект не применён`, save: null };
    }
    if (rule.duration) {
      const duration: TimedSpec = info.grievous && info.group === 'spear'
        ? { value: 2, unit: 'rounds', expiry: 'turn-start', label: '2 раунда' }
        : info.grievous && info.group === 'sword'
          ? { value: 1, unit: 'rounds', expiry: 'turn-end', label: 'до конца вашего следующего хода' }
          : rule.duration;
      await applyTimedCritSpecCondition(attacker, target, rule.condition, rule.value, duration, info.groupLabel);
      return { ...baseOut, applied: true, summary: `Наложено: ${condLabel} (${duration.label})`, save: null };
    } else {
      const existing = target.getCondition?.(rule.condition) ?? null;
      const alreadyAtLeast = existing && (rule.value === null || (typeof existing.value === 'number' && existing.value >= rule.value));
      if (alreadyAtLeast) {
        return { ...baseOut, applied: false, summary: `«${condLabel}» уже действует на цели`, save: null };
      }
      await target.increaseCondition(rule.condition, rule.value ? { min: rule.value } : undefined);
      return { ...baseOut, applied: true, summary: `Наложено: ${condLabel}`, save: null };
    }
  }

  // Persistent damage
  const typeLabel = DAMAGE_TYPE_GENITIVE[rule.damageType] ?? rule.damageType;
  if (isTargetImmuneToDamageType(target, rule.damageType)) {
    return { ...baseOut, applied: false, summary: `Цель имеет иммунитет к урону ${typeLabel} — эффект не применён`, save: null };
  }
  const die = info.grievous && info.group === 'dart' ? '2d6' : rule.die;
  const potency = rule.addPotency ? Math.max(0, Math.trunc(info.potency ?? 0)) : 0;
  const formula = potency > 0 ? `${die} + ${potency}` : die;
  const base = G.game.pf2e.ConditionManager.getCondition('persistent-damage').toObject();
  const source = G.foundry.utils.mergeObject(base, {
    system: { persistent: { formula, damageType: rule.damageType, dc: 15 } },
    flags: { lodge: { critSpec: true } },
  });
  await target.createEmbeddedDocuments('Item', [source]);
  return {
    ...baseOut,
    applied: true,
    summary: `Наложено: продолжительный урон ${formula} ${typeLabel} (КС 15)`,
    save: null,
  };
}
