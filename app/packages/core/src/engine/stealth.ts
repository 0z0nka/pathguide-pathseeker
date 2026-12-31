/**
 * Тайная скрытность (Спрятаться / Красться / Поиск) по правилам PF2e:
 * - Состояние скрытности («Спрятан» / «Необнаружен») ведётся отдельно против каждого наблюдателя
 *   в flags.lodge.secretStealth и НИКОГДА не отправляется игрокам (видит только Ведущий в Ложе).
 * - Один тайный бросок Скрытности сверяется с КС Восприятия выбранных врагов (или всех врагов в бою).
 * - Атака из скрытности автоматически делает цель «Застигнутой врасплох» (−2 к КБ) при расчёте броска
 *   (без спойлера в окне подготовки игрока), а затем скрытность автоматически спадает.
 * - Атака врага по тайно спрятанному/необнаруженному герою вызывает чистую проверку КС 11 у Ведущего.
 * - Успешный «Поиск» (Seek) врага понижает «Необнаружен → Спрятан → Замечен».
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { pf2eDegreeOfSuccess } from './actions.ts';
import type { Outcome, RollRequest } from './rolls.ts';

type Any = any;
const G = globalThis as Any;

export type SecretStealthState = 'hidden' | 'undetected';
export type SecretStealthMap = Record<string, SecretStealthState>;

/** Запасной ключ, когда «Спрятаться» / «Красться» используется вне боя без выбранной цели. */
export const STEALTH_ALL_KEY = '__all__';

const OFF_GUARD_UUID = 'Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg';

const STATE_LABEL: Record<SecretStealthState, string> = {
  hidden: 'Спрятан',
  undetected: 'Необнаружен',
};

const OUTCOME_LABEL: Record<Outcome, string> = {
  criticalSuccess: 'Крит. успех',
  success: 'Успех',
  failure: 'Провал',
  criticalFailure: 'Крит. провал',
};

/** Читает карту тайной скрытности актёра (observerId -> 'hidden' | 'undetected'). */
export function readSecretStealth(actor: Any): SecretStealthMap {
  const raw = actor?.flags?.lodge?.secretStealth;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: SecretStealthMap = {};
  for (const [key, val] of Object.entries(raw)) {
    if (key && (val === 'hidden' || val === 'undetected')) out[key] = val;
  }
  return out;
}

/** Есть ли у актёра хотя бы одна запись тайной скрытности. */
export function hasAnySecretStealth(actor: Any): boolean {
  return Object.keys(readSecretStealth(actor)).length > 0;
}

/** Тайное состояние скрытности актёра относительно конкретного наблюдателя (или общего ключа). */
export function secretStealthAgainst(actor: Any, observerId: string | null | undefined): SecretStealthState | null {
  const map = readSecretStealth(actor);
  if (observerId && map[observerId]) return map[observerId]!;
  if (map[STEALTH_ALL_KEY]) return map[STEALTH_ALL_KEY]!;
  return null;
}

/** Спрятан/необнаружен ли актёр относительно наблюдателя (учитывая и тайный стелс, и видимые состояния). */
export function stealthStateAgainst(actor: Any, observer: Any): SecretStealthState | null {
  if (!actor) return null;
  const secret = secretStealthAgainst(actor, observer?.id ?? null);
  if (secret) return secret;
  if (actor.hasCondition?.('undetected') || actor.getCondition?.('undetected')) return 'undetected';
  if (actor.hasCondition?.('hidden') || actor.getCondition?.('hidden')) return 'hidden';
  return null;
}

/** Записывает карту тайной скрытности актёра (или удаляет флаг, если карта пуста). */
export async function writeSecretStealth(actor: Any, next: SecretStealthMap): Promise<void> {
  if (!actor) return;
  const entries = Object.entries(next).filter(([, v]) => v === 'hidden' || v === 'undetected');
  if (entries.length === 0) {
    if (actor.flags?.lodge?.secretStealth !== undefined) {
      await actor.update({ 'flags.lodge.-=secretStealth': null });
    }
    return;
  }
  const clean = Object.fromEntries(entries);
  const replace = typeof G._replace === 'function' ? G._replace(clean) : clean;
  await actor.update({ 'flags.lodge.secretStealth': replace });
}

/** Снимает тайную скрытность целиком, по состоянию или относительно одного наблюдателя. */
export async function clearSecretStealth(
  actor: Any,
  filter?: { state?: SecretStealthState; observerId?: string },
): Promise<boolean> {
  const cur = readSecretStealth(actor);
  const keys = Object.keys(cur);
  if (!keys.length) return false;
  if (!filter || (!filter.state && !filter.observerId)) {
    await writeSecretStealth(actor, {});
    return true;
  }
  const next: SecretStealthMap = {};
  let changed = false;
  for (const [k, v] of Object.entries(cur)) {
    const matchState = !filter.state || v === filter.state;
    const matchObs = !filter.observerId || k === filter.observerId;
    if (matchState && matchObs) {
      changed = true;
    } else {
      next[k] = v;
    }
  }
  if (changed) await writeSecretStealth(actor, next);
  return changed;
}

/** Убирает погибшего/вышедшего наблюдателя из карт тайной скрытности всех актёров. */
export async function pruneStealthObserver(actors: Any[], observerId: string): Promise<void> {
  for (const actor of actors) {
    const cur = readSecretStealth(actor);
    if (!(observerId in cur)) continue;
    const next = { ...cur };
    delete next[observerId];
    await writeSecretStealth(actor, next);
  }
}

/** Наблюдатели по умолчанию для «Спрятаться» / «Красться»: выбранные цели или все живые противники в бою. */
export function defaultStealthObservers(actor: Any, explicitTargets: Any[]): Any[] {
  const filtered = explicitTargets.filter((t) => t && t.id !== actor.id);
  if (filtered.length) return filtered;
  const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
  if (!combat?.started) return [];
  const actorIsParty = actor.alliance === 'party' || (actor.type === 'character' && actor.alliance !== 'opposition');
  const seen = new Set<string>();
  const out: Any[] = [];
  for (const c of combat.combatants?.contents ?? []) {
    if (c.defeated) continue;
    const other = c.actor;
    if (!other || other.id === actor.id || other.isDead || seen.has(other.id)) continue;
    const otherIsParty = other.alliance === 'party' || (other.type === 'character' && other.alliance !== 'opposition');
    if (actorIsParty === otherIsParty) continue;
    seen.add(other.id);
    out.push(other);
  }
  return out;
}

function perceptionDcOf(actor: Any): number {
  const dc = Number(actor?.perception?.dc?.value ?? actor?.system?.perception?.dc);
  if (Number.isFinite(dc) && dc > 0) return Math.trunc(dc);
  const mod = Number(actor?.perception?.mod ?? actor?.system?.perception?.mod ?? 0);
  return 10 + (Number.isFinite(mod) ? Math.trunc(mod) : 0);
}

function stealthDcOf(actor: Any): number {
  const dc = Number(actor?.skills?.stealth?.dc?.value);
  if (Number.isFinite(dc) && dc > 0) return Math.trunc(dc);
  const mod = Number(actor?.skills?.stealth?.mod ?? actor?.skills?.stealth?.check?.mod ?? 0);
  return 10 + (Number.isFinite(mod) ? Math.trunc(mod) : 0);
}

/** Проверяет, был ли актёр уже скрыт/необнаружен относительно наблюдателя (или невидим) ДО начала «Красться». */
function wasStealthyAgainst(
  actor: Any,
  observerId: string | null,
  curMap: SecretStealthMap,
  globalPrev: SecretStealthState | null,
): boolean {
  if (actor?.hasCondition?.('invisible') || actor?.getCondition?.('invisible')) return true;
  if (observerId && (curMap[observerId] === 'hidden' || curMap[observerId] === 'undetected')) return true;
  if (observerId && curMap[observerId] === undefined && (globalPrev === 'hidden' || globalPrev === 'undetected')) return true;
  if (!observerId && (globalPrev === 'hidden' || globalPrev === 'undetected')) return true;
  if (actor?.hasCondition?.('undetected') || actor?.getCondition?.('undetected')) return true;
  if (actor?.hasCondition?.('hidden') || actor?.getCondition?.('hidden')) return true;
  return false;
}

/** Применяет итог тайного броска «Спрятаться» или «Красться» к каждому наблюдателю отдельно. */
export async function resolveSecretStealthCheck(
  actor: Any,
  kind: 'hide' | 'sneak',
  total: number,
  die: number | null,
  observers: Any[],
  fallbackOutcome: Outcome | null,
): Promise<{ notes: string[] }> {
  const cur = readSecretStealth(actor);
  const next: SecretStealthMap = { ...cur };
  const notes: string[] = [];
  const isInvisible = Boolean(actor?.hasCondition?.('invisible') || actor?.getCondition?.('invisible'));

  if (observers.length === 0) {
    // Вне боя без цели: используем общий ключ.
    const prev = next[STEALTH_ALL_KEY] ?? null;
    if (kind === 'hide') {
      if (fallbackOutcome === 'criticalSuccess' || fallbackOutcome === 'success') {
        next[STEALTH_ALL_KEY] = prev === 'undetected' ? 'undetected' : 'hidden';
        notes.push(`${actor.name}: 🔒 ${STATE_LABEL[next[STEALTH_ALL_KEY]!]} (тайно)`);
      } else if (fallbackOutcome === 'failure' || fallbackOutcome === 'criticalFailure') {
        if (isInvisible) {
          next[STEALTH_ALL_KEY] = 'hidden';
          notes.push(`${actor.name}: провал «Спрятаться», но невидим → 🔒 Спрятан`);
        } else {
          delete next[STEALTH_ALL_KEY];
          notes.push(`${actor.name}: провал — остаётся замечен`);
        }
      }
    } else {
      if (!wasStealthyAgainst(actor, null, cur, prev)) {
        delete next[STEALTH_ALL_KEY];
        notes.push(`${actor.name}: замечен ещё до начала движения — «Красться» не даёт скрытности`);
      } else if (fallbackOutcome === 'criticalSuccess' || fallbackOutcome === 'success') {
        next[STEALTH_ALL_KEY] = 'undetected';
        notes.push(`${actor.name}: 🔒 Необнаружен (тайно)`);
      } else if (fallbackOutcome === 'failure') {
        next[STEALTH_ALL_KEY] = 'hidden';
        notes.push(`${actor.name}: провал «Красться» — 🔒 Спрятан (или замечен, если нет укрытия)`);
      } else if (fallbackOutcome === 'criticalFailure') {
        if (isInvisible) {
          next[STEALTH_ALL_KEY] = 'hidden';
          notes.push(`${actor.name}: крит. провал «Красться», но невидим → 🔒 Спрятан`);
        } else {
          delete next[STEALTH_ALL_KEY];
          notes.push(`${actor.name}: крит. провал — замечен`);
        }
      }
    }
    await writeSecretStealth(actor, next);
    return { notes };
  }

  // Если раньше был общий стелс, переносим его на конкретных наблюдателей.
  const globalPrev = cur[STEALTH_ALL_KEY] ?? null;
  if (globalPrev) delete next[STEALTH_ALL_KEY];

  for (const obs of observers) {
    const dc = perceptionDcOf(obs);
    const deg = pf2eDegreeOfSuccess(total, die, dc);
    const prev = cur[obs.id] ?? globalPrev;
    const obsName = String(obs.name ?? 'Цель');
    if (kind === 'hide') {
      if (deg.outcome === 'criticalSuccess' || deg.outcome === 'success') {
        const st: SecretStealthState = prev === 'undetected' ? 'undetected' : 'hidden';
        next[obs.id] = st;
        notes.push(`${obsName} (КС Воспр. ${dc}): ${OUTCOME_LABEL[deg.outcome]} → 🔒 ${STATE_LABEL[st]}`);
      } else if (isInvisible) {
        next[obs.id] = 'hidden';
        notes.push(`${obsName} (КС Воспр. ${dc}): ${OUTCOME_LABEL[deg.outcome]}, но невидим → 🔒 Спрятан`);
      } else {
        delete next[obs.id];
        notes.push(`${obsName} (КС Воспр. ${dc}): ${OUTCOME_LABEL[deg.outcome]} → замечен`);
      }
    } else {
      if (!wasStealthyAgainst(actor, obs.id, cur, globalPrev)) {
        delete next[obs.id];
        notes.push(`${obsName} (КС Воспр. ${dc}): замечен ещё до начала движения — «Красться» не даёт скрытности`);
        continue;
      }
      if (deg.outcome === 'criticalSuccess' || deg.outcome === 'success') {
        next[obs.id] = 'undetected';
        notes.push(`${obsName} (КС Воспр. ${dc}): ${OUTCOME_LABEL[deg.outcome]} → 🔒 Необнаружен`);
      } else if (deg.outcome === 'failure') {
        next[obs.id] = 'hidden';
        notes.push(`${obsName} (КС Воспр. ${dc}): Провал → 🔒 Спрятан (или замечен без укрытия)`);
      } else if (isInvisible) {
        next[obs.id] = 'hidden';
        notes.push(`${obsName} (КС Воспр. ${dc}): Крит. провал, но невидим → 🔒 Спрятан`);
      } else {
        delete next[obs.id];
        notes.push(`${obsName} (КС Воспр. ${dc}): Крит. провал → замечен`);
      }
    }
  }

  // Если ни от одного наблюдателя скрытности не осталось (и актёр не невидим), снимаем устаревшие видимые состояния hidden/undetected.
  if (kind === 'sneak' && !isInvisible && Object.keys(next).length === 0) {
    if (actor?.getCondition?.('undetected')) await actor.decreaseCondition('undetected', { forceRemove: true });
    if (actor?.getCondition?.('hidden')) await actor.decreaseCondition('hidden', { forceRemove: true });
  }

  await writeSecretStealth(actor, next);
  return { notes };
}

/** Применяет итог действия «Поиск» (Seek) против тайно (или явно) скрытых целей. */
export async function resolveSeekAgainstHidden(
  seeker: Any,
  total: number,
  die: number | null,
  explicitTargets: Any[],
): Promise<{ notes: string[] }> {
  const candidates: Any[] = [];
  const seen = new Set<string>();
  const addIfHidden = (other: Any): void => {
    if (!other || other.id === seeker.id || seen.has(other.id)) return;
    if (stealthStateAgainst(other, seeker)) {
      seen.add(other.id);
      candidates.push(other);
    }
  };

  if (explicitTargets.length) {
    for (const t of explicitTargets) addIfHidden(t);
  } else {
    const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
    if (combat?.started) {
      const seekerIsParty = seeker.alliance === 'party' || (seeker.type === 'character' && seeker.alliance !== 'opposition');
      for (const c of combat.combatants?.contents ?? []) {
        if (c.defeated) continue;
        const other = c.actor;
        if (!other || other.isDead) continue;
        const otherIsParty = other.alliance === 'party' || (other.type === 'character' && other.alliance !== 'opposition');
        if (seekerIsParty === otherIsParty) continue;
        addIfHidden(other);
      }
    }
  }

  const expandGlobalStealth = (map: Record<string, SecretStealthState>, targetActor: Any): Record<string, SecretStealthState> => {
    if (!(STEALTH_ALL_KEY in map)) return { ...map };
    const globalState = map[STEALTH_ALL_KEY]!;
    const expanded: Record<string, SecretStealthState> = { ...map };
    delete expanded[STEALTH_ALL_KEY];
    const targetIsParty = targetActor.alliance === 'party' || (targetActor.type === 'character' && targetActor.alliance !== 'opposition');
    const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
    if (combat?.combatants?.contents?.length) {
      for (const c of combat.combatants.contents) {
        if (c.defeated) continue;
        const other = c.actor;
        if (!other || other.isDead || other.id === targetActor.id) continue;
        const otherIsParty = other.alliance === 'party' || (other.type === 'character' && other.alliance !== 'opposition');
        if (targetIsParty === otherIsParty) continue;
        if (!(other.id in expanded)) expanded[other.id] = globalState;
      }
    }
    if (!(seeker.id in expanded)) expanded[seeker.id] = globalState;
    return expanded;
  };

  const notes: string[] = [];
  for (const target of candidates) {
    const dc = stealthDcOf(target);
    const deg = pf2eDegreeOfSuccess(total, die, dc);
    const secretMap = readSecretStealth(target);
    const secretState = secretMap[seeker.id] ?? secretMap[STEALTH_ALL_KEY] ?? null;
    const targetName = String(target.name ?? 'Цель');

    if (deg.outcome === 'criticalSuccess') {
      if (secretState) {
        const next = expandGlobalStealth(secretMap, target);
        delete next[seeker.id];
        await writeSecretStealth(target, next);
      }
      if (target.getCondition?.('undetected')) await target.decreaseCondition('undetected', { forceRemove: true });
      if (target.getCondition?.('hidden')) await target.decreaseCondition('hidden', { forceRemove: true });
      notes.push(`${targetName} (КС Скр. ${dc}): Крит. успех → Замечен`);
    } else if (deg.outcome === 'success') {
      if (secretState === 'undetected') {
        const next = expandGlobalStealth(secretMap, target);
        next[seeker.id] = 'hidden';
        await writeSecretStealth(target, next);
        notes.push(`${targetName} (КС Скр. ${dc}): Успех → Необнаружен → Спрятан`);
      } else if (secretState === 'hidden') {
        const next = expandGlobalStealth(secretMap, target);
        delete next[seeker.id];
        await writeSecretStealth(target, next);
        notes.push(`${targetName} (КС Скр. ${dc}): Успех → Спрятан → Замечен`);
      } else if (target.getCondition?.('undetected')) {
        await target.decreaseCondition('undetected', { forceRemove: true });
        if (!target.getCondition?.('hidden')) await target.increaseCondition('hidden');
        notes.push(`${targetName} (КС Скр. ${dc}): Успех → Необнаружен → Спрятан`);
      } else if (target.getCondition?.('hidden')) {
        await target.decreaseCondition('hidden', { forceRemove: true });
        notes.push(`${targetName} (КС Скр. ${dc}): Успех → Спрятан → Замечен`);
      }
    } else {
      notes.push(`${targetName} (КС Скр. ${dc}): ${OUTCOME_LABEL[deg.outcome]} — остаётся скрыт`);
    }
  }
  return { notes };
}

/** Понижает скрытность тайно необнаруженных целей до «Спрятан» для союзников актёра («Указать»). */
export async function resolvePointOut(
  actor: Any,
  explicitTargets: Any[],
  allActors: Any[],
): Promise<{ notes: string[] }> {
  const actorIsParty = actor.alliance === 'party' || (actor.type === 'character' && actor.alliance !== 'opposition');
  const allies: Any[] = [];
  const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
  if (combat?.started) {
    for (const c of combat.combatants?.contents ?? []) {
      if (c.defeated) continue;
      const other = c.actor;
      if (!other || other.id === actor.id || other.isDead) continue;
      const otherIsParty = other.alliance === 'party' || (other.type === 'character' && other.alliance !== 'opposition');
      if (otherIsParty === actorIsParty) allies.push(other);
    }
  } else {
    for (const other of allActors) {
      if (!other || other.id === actor.id || other.isDead) continue;
      const otherIsParty = other.alliance === 'party' || (other.type === 'character' && other.alliance !== 'opposition');
      if (otherIsParty === actorIsParty) allies.push(other);
    }
  }

  let candidates: Any[] = explicitTargets.filter((t) => t && t.id !== actor.id);
  if (candidates.length === 0) {
    const pool = combat?.started
      ? (combat.combatants?.contents ?? []).filter((c: Any) => !c.defeated).map((c: Any) => c.actor).filter(Boolean)
      : allActors;
    candidates = pool.filter((other: Any) => {
      if (!other || other.id === actor.id || other.isDead) return false;
      const map = readSecretStealth(other);
      const hasSecretUndetected =
        map[STEALTH_ALL_KEY] === 'undetected' || allies.some((ally) => map[ally.id] === 'undetected');
      return hasSecretUndetected || Boolean(other.getCondition?.('undetected'));
    });
  }

  const notes: string[] = [];
  for (const target of candidates) {
    const targetName = String(target.name ?? 'Цель');
    const secretMap = readSecretStealth(target);
    const nextMap: SecretStealthMap = { ...secretMap };
    let changed = false;

    if (nextMap[STEALTH_ALL_KEY] === 'undetected') {
      delete nextMap[STEALTH_ALL_KEY];
      for (const ally of allies) {
        if (!nextMap[ally.id] || nextMap[ally.id] === 'undetected') nextMap[ally.id] = 'hidden';
      }
      changed = true;
    }
    for (const ally of allies) {
      if (nextMap[ally.id] === 'undetected') {
        nextMap[ally.id] = 'hidden';
        changed = true;
      }
    }
    if (changed) {
      await writeSecretStealth(target, nextMap);
    }
    if (target.getCondition?.('undetected')) {
      await target.decreaseCondition('undetected', { forceRemove: true });
      if (!target.getCondition?.('hidden')) await target.increaseCondition('hidden');
      changed = true;
    }
    if (changed) {
      notes.push(`${targetName}: Необнаружен → Спрятан для союзников`);
    } else {
      notes.push(`${targetName}: цель уже замечена или только Спрятана`);
    }
  }
  if (!candidates.length) {
    notes.push('Нет необнаруженных врагов, на которых можно указать');
  }
  return { notes };
}

/** Эфемерный эффект «Застигнут врасплох» для цели при атаке из скрытности или прицельном Финте. */
function stealthOffGuardEphemeral(label?: string | null): Any {
  const condDoc = G.fromUuidSync?.(OFF_GUARD_UUID);
  if (condDoc && typeof condDoc.toObject === 'function') {
    const src = condDoc.toObject();
    src._id = G.foundry.utils.randomID(16);
    if (label) src.name = `Застигнут врасплох (${label})`;
    return src;
  }
  const textLabel = label ? `Застигнут врасплох (${label})` : 'Застигнут врасплох (из скрытности)';
  return {
    _id: G.foundry.utils.randomID(16),
    type: 'effect',
    name: textLabel,
    img: 'systems/pf2e/icons/conditions-2/status_off_guard.webp',
    system: {
      slug: 'lodge-stealth-off-guard',
      description: { value: '<p>Цель застигнута врасплох (−2 к КБ).</p>' },
      rules: [
        { key: 'RollOption', domain: 'all', option: 'self:condition:off-guard' },
        { key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: -2, label: textLabel },
      ],
      duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
      start: { value: 0, initiative: null },
      tokenIcon: { show: false },
      traits: { value: [], rarity: 'common' },
      level: { value: 1 },
    },
  };
}

/**
 * На время расчёта броска атаки делает цель «Застигнутой врасплох» (−2 к КБ), если атакующий скрыт от неё
 * или активен прицельный эффект (например, Финт или «Проскочить за спину»).
 * Совместимо с withCover (сохраняет и восстанавливает предыдущий дескриптор getContextualClone).
 */
export async function withStealthOffGuard<T>(
  target: Any,
  active: boolean,
  action: () => Promise<T>,
  label?: string | null,
): Promise<T> {
  if (!target || !active) return action();
  if (target.hasCondition?.('off-guard') || target.getCondition?.('off-guard')) return action();
  const prevDesc = Object.getOwnPropertyDescriptor(target, 'getContextualClone');
  const original = target.getContextualClone;
  if (typeof original !== 'function') return action();
  const ephemeralItem = stealthOffGuardEphemeral(label);
  Object.defineProperty(target, 'getContextualClone', {
    value(this: Any, options: string[] = [], ephemeral: Any[] = [], ...rest: Any[]) {
      return original.call(this, options, [...(ephemeral ?? []), ephemeralItem], ...rest);
    },
    configurable: true,
    writable: true,
  });
  try {
    return await action();
  } finally {
    if (prevDesc) Object.defineProperty(target, 'getContextualClone', prevDesc);
    else delete target.getContextualClone;
  }
}

/** Ищет на цели прицельный эффект «Застигнут врасплох» для данного атакующего (Финт / Проскочить за спину). */
export function findTargetedOffGuardEffect(attacker: Any, target: Any, isMelee: boolean): Any | null {
  if (!attacker || !target) return null;
  for (const eff of target.itemTypes?.effect ?? []) {
    if (eff.isExpired || eff.remainingDuration?.expired === true) continue;
    const unit = eff.system?.duration?.unit;
    const timed = unit && unit !== 'unlimited' && unit !== 'encounter';
    const remRaw = eff.remainingDuration?.remaining;
    if (timed && typeof remRaw === 'number' && (unit === 'rounds' ? remRaw < 0 : remRaw <= 0)) continue;
    const info = eff.flags?.lodge?.targetedOffGuard;
    if (!info || info.attackerId !== attacker.id) continue;
    if (info.meleeOnly && !isMelee) continue;
    return eff;
  }
  return null;
}

/** Разбивает ли этот бросок скрытность атакующего (атака, не-скрытное заклинание). */
export function shouldBreakStealthOnRoll(request: RollRequest, item?: Any): boolean {
  if (request.kind === 'strike') return true;
  if (request.kind === 'spell-attack' || request.kind === 'spell-damage') {
    const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
    return !traits.includes('subtle');
  }
  return false;
}

const STEALTH_BREAKING_ACTIONS = new Set([
  'grapple',
  'trip',
  'shove',
  'disarm',
  'reposition',
  'demoralize',
  'feint',
  'perform',
  'force-open',
  'coerce',
  'command-an-animal',
]);

/** Разбивает ли это базовое действие скрытность. */
export function shouldBreakStealthOnBasicAction(slug: string): boolean {
  return STEALTH_BREAKING_ACTIONS.has(slug);
}

/** Разбивает скрытность (тайную и видимую от Отвлечения внимания) после атаки или громкого действия. */
export async function breakStealth(actor: Any): Promise<boolean> {
  if (!actor) return false;
  let broken = await clearSecretStealth(actor);
  if (actor.getCondition?.('hidden')) {
    await actor.decreaseCondition('hidden', { forceRemove: true });
    broken = true;
  }
  if (actor.getCondition?.('undetected')) {
    await actor.decreaseCondition('undetected', { forceRemove: true });
    broken = true;
  }
  return broken;
}

/** Текстовое описание тайной скрытности для листа Ведущего и трекера боя. */
export function secretStealthSummaries(actor: Any): {
  id: string;
  state: SecretStealthState;
  name: string;
  shortName: string;
  observerIds: string[];
}[] {
  const map = readSecretStealth(actor);
  const byState: Record<SecretStealthState, string[]> = { hidden: [], undetected: [] };
  for (const [obsId, st] of Object.entries(map)) {
    byState[st].push(obsId);
  }
  const out: { id: string; state: SecretStealthState; name: string; shortName: string; observerIds: string[] }[] = [];
  for (const state of ['undetected', 'hidden'] as const) {
    const ids = byState[state];
    if (!ids.length) continue;
    const label = STATE_LABEL[state];
    const specific = ids.filter((id) => id !== STEALTH_ALL_KEY);
    const names = specific
      .map((id) => G.game?.actors?.get?.(id)?.name)
      .filter((n): n is string => typeof n === 'string' && n.length > 0);
    const name = names.length ? `🔒 ${label} (от: ${names.join(', ')})` : `🔒 ${label} (тайно)`;
    const shortName = names.length ? `🔒 ${label} (${names.length})` : `🔒 ${label}`;
    out.push({ id: `secret-stealth:${state}`, state, name, shortName, observerIds: ids });
  }
  return out;
}
