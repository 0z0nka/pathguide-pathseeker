/**
 * Алхимические бомбы, боеприпасы и перезарядка оружия (Блок 3.4 + аудит v0.4.2).
 *
 * Режим учёта боеприпасов и перезарядки выключен по умолчанию и включается
 * отдельно для каждого игрока в настройках Путеискателя (или в Ложе для героев без телефона).
 * Алхимические бомбы списываются всегда при броске через «Удары».
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { combatCard } from './combat-cards.ts';

type Any = any;

export interface AmmoReloadMode {
  enabled: boolean;
  strict: boolean;
}

export interface AmmoOptionView {
  id: string;
  name: string;
  quantity: number;
  uses: { value: number; max: number } | null;
  special: boolean;
  uuid: string | null;
}

export interface WeaponAmmoControlView {
  reload: number;
  unloaded: boolean;
  strict: boolean;
  selectedAmmoId: string | null;
  options: AmmoOptionView[];
  /** Вместимость барабана/стволов (capacity-N или double-barrel; 1 для обычного). */
  capacity?: number;
  /** Сколько камор/стволов сейчас заряжено (для capacity-N / double-barrel). */
  loaded?: number;
  /** Многозарядное оружие с магазином (repeating). */
  repeating?: boolean;
  /** У repeating-оружия текущий магазин пуст — «Перезарядить» заменит магазин. */
  needsMagazineSwap?: boolean;
}

export function isAlchemicalBomb(item: Any): boolean {
  if (!item || item.type !== 'weapon') return false;
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  return traits.includes('bomb');
}

function weaponTraits(item: Any): string[] {
  return Array.isArray(item?.system?.traits?.value)
    ? item.system.traits.value.map((t: Any) => String(t).toLowerCase())
    : [];
}

export function isRepeatingWeapon(item: Any): boolean {
  if (!item || item.type !== 'weapon') return false;
  return weaponTraits(item).includes('repeating');
}

export function weaponCapacity(item: Any): number {
  if (!item || item.type !== 'weapon') return 1;
  const traits = weaponTraits(item);
  for (const t of traits) {
    const m = /^capacity-(\d+)$/.exec(t);
    if (m) return Math.max(1, Math.trunc(Number(m[1])));
  }
  if (traits.includes('double-barrel')) return 2;
  const cap = Number(item.system?.ammo?.capacity ?? 0) || 0;
  return cap > 1 ? Math.trunc(cap) : 1;
}

export function weaponLoadedChambers(item: Any): number {
  const cap = weaponCapacity(item);
  if (cap <= 1) return item?.flags?.lodge?.unloaded ? 0 : 1;
  const raw = item?.flags?.lodge?.loadedChambers;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(cap, Math.trunc(raw)));
  }
  return item?.flags?.lodge?.unloaded ? 0 : cap;
}

export function weaponReloadValue(item: Any): number {
  if (!item || item.type !== 'weapon') return 0;
  const raw = item.system?.reload?.value;
  if (raw === null || raw === undefined || raw === '' || raw === '-') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

export function weaponUsesAmmo(item: Any): boolean {
  if (!item || item.type !== 'weapon' || isAlchemicalBomb(item)) return false;
  // Комбинированное оружие в ближнем бою (toMeleeUsage) не очищает system.ammo.baseType!
  if (item.isMelee === true || item.flags?.pf2e?.comboMeleeUsage === true) return false;
  const traits = weaponTraits(item);
  // В PF2e метательное оружие имеет признаки thrown, thrown-10, thrown-20, thrown-30 и т. д.
  if (traits.some((t) => t === 'thrown' || t.startsWith('thrown-'))) return false;
  if (item.system?.ammo?.baseType) return true;
  const isRanged = item.isRanged === true || item.isMelee === false;
  if (!isRanged) return false;
  // Исключаем полностью бесконечно-зарядное оружие (нет ammo и нет reload) только если это не лук/арбалет/праща/огнестрел/дротики.
  const group = String(item.group ?? item.system?.group ?? '').toLowerCase();
  return ['bow', 'crossbow', 'sling', 'firearm', 'dart'].includes(group) || weaponReloadValue(item) > 0;
}

export function isSpecialAmmo(ammo: Any): boolean {
  if (!ammo || ammo.isIdentified === false) return false;
  const traits: string[] = Array.isArray(ammo.system?.traits?.value) ? ammo.system.traits.value : [];
  if (!traits.includes('magical') && !traits.includes('alchemical')) return false;
  const card = combatCard(ammo);
  const level = Number(ammo.system?.level?.value ?? ammo.level ?? card?.level ?? 0) || 0;
  const rules = ammo.system?.rules;
  const hasRules = Array.isArray(rules) && rules.length > 0;
  if (level === 0 && !card?.activate && !card?.damages?.length && !card?.checks?.length && !card?.effects?.length && !card?.spells?.length && !hasRules) {
    return false;
  }
  return true;
}

type AmmoFamilyKind = 'arrow' | 'bolt' | 'sling' | 'round' | 'dart' | 'crossbow-magazine' | 'firearm-magazine';

function normalizeAmmoBaseAlias(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s === 'magazine-repeating-crossbow') return 'repeating-crossbow-magazine';
  if (s === 'magazine-repeating-hand-crossbow') return 'repeating-hand-crossbow-magazine';
  if (s === 'magazine-repeating-heavy-crossbow') return 'repeating-heavy-crossbow-magazine';
  return s;
}

function ammoFamily(text: string): AmmoFamilyKind | null {
  const s = text.toLowerCase();
  if (
    /repeating[\s-]*(?:hand[\s-]*|heavy[\s-]*)?crossbow[\s-]*magazine|magazine[\s-]*repeating[\s-]*(?:hand[\s-]*|heavy[\s-]*)?crossbow|обойм[а-яё]*\s+многозарядн[а-яё]*(?:\s+(?:ручн|тяж)[а-яё]*)?\s+арбалет/.test(
      s,
    )
  ) {
    return 'crossbow-magazine';
  }
  if (
    /8-round-magazine|magazine-with-\d+-pellets|drum[\s-]*magazine|магазин|обойм[а-яё]*\s+на\s+\d+\s+пул/.test(s)
  ) {
    return 'firearm-magazine';
  }
  if (/arrow|стрел/.test(s)) return 'arrow';
  if (/bolt|болт/.test(s)) return 'bolt';
  if (/\bsling\b|sling-bullet|bullet.*sling|catapult-stones|пращ|снаряд[а-яё]*\s+рюкзака-катапульт|пул[яи]\s+для\s+пращ|пул[яи]\s+из\s+большого\s+камня|big-rock-bullet|wooden-taws/.test(s)) {
    return 'sling';
  }
  if (/dart|дротик/.test(s)) return 'dart';
  if (/round|shot|pellet|cartridge|патрон|пул|картеч|дроб/.test(s)) return 'round';
  return null;
}

function weaponAmmoFamily(weapon: Any): AmmoFamilyKind | null {
  const baseType = String(weapon.system?.ammo?.baseType ?? '').trim();
  if (baseType) {
    const f = ammoFamily(baseType);
    if (f) return f;
  }
  const group = String(weapon.group ?? weapon.system?.group ?? '').toLowerCase();
  if (isRepeatingWeapon(weapon)) {
    if (group === 'crossbow') return 'crossbow-magazine';
    if (group === 'firearm') return 'firearm-magazine';
  }
  if (group === 'bow') return 'arrow';
  if (group === 'crossbow') return 'bolt';
  if (group === 'sling') return 'sling';
  if (group === 'firearm') return 'round';
  if (group === 'dart') return 'dart';
  return ammoFamily(`${weapon.slug ?? ''} ${weapon.name ?? ''}`);
}

export function ammoItemMatchesWeapon(ammo: Any, weapon: Any): boolean {
  const rawBaseType = String(weapon.system?.ammo?.baseType ?? '').trim().toLowerCase();
  const baseType = rawBaseType ? normalizeAmmoBaseAlias(rawBaseType) : '';
  const rawAmmoBase = String(ammo.system?.baseItem ?? '').trim().toLowerCase();
  const ammoBase = rawAmmoBase ? normalizeAmmoBaseAlias(rawAmmoBase) : '';
  if (baseType && ammoBase && baseType === ammoBase) return true;
  // Тип снаряда задан в справочнике. «Выстрел» в названии не делает стрелу патроном.
  const allowed: string[] | null = ammo._source?.system?.craftableAs ?? ammo.system?.craftableAs;
  if (!ammoBase && Array.isArray(allowed) && weaponUsesAmmo(weapon) && !isRepeatingWeapon(weapon)) {
    if (!allowed.length) return true;
    return allowed.some(t=>t===baseType || (t==='rounds' && baseType.startsWith('rounds-')));
  }

  const ammoSlug = normalizeAmmoBaseAlias(String(ammo.slug ?? ammo.system?.slug ?? ''));
  if (baseType && ammoSlug && (ammoSlug === baseType || ammoSlug.startsWith(`${baseType}-`))) return true;

  const wFam = weaponAmmoFamily(weapon);
  const aFam = ammoFamily(`${ammoBase} ${ammoSlug} ${ammo.name ?? ''}`);
  if (wFam && aFam) {
    if (wFam === aFam) return true;
    // Специальные/магические патроны и болты нельзя путать с чужими магазинами.
    if (aFam === 'crossbow-magazine' || aFam === 'firearm-magazine') return false;
    return false;
  }
  // Магазины не подходят к обычному (не repeating) оружию.
  if (aFam === 'crossbow-magazine' || aFam === 'firearm-magazine') return false;
  // Для универсальных магических боеприпасов (когда baseItem и название без явного семейства).
  if (!ammoBase && !aFam && isSpecialAmmo(ammo)) return wFam !== 'crossbow-magazine' && wFam !== 'firearm-magazine';
  return !wFam;
}

export function ammoRemainingCount(ammo: Any): number {
  if (ammo?.flags?.lodge?.emptyMagazine === true) return 0;
  const qty = Math.max(0, Math.trunc(Number(ammo?.quantity ?? ammo?.system?.quantity ?? 0) || 0));
  if (qty <= 0) return 0;
  const uses = ammo?.system?.uses;
  const max = Number(uses?.max ?? 0) || 0;
  if (max > 1) {
    const val = Math.max(0, Math.trunc(Number(uses?.value ?? max) || 0));
    return (qty - 1) * max + val;
  }
  return qty;
}

/** Проверяет, есть ли у repeating-оружия запасной полный магазин (кроме текущего пустого на 0 зарядов). */
export function hasReserveMagazine(ammo: Any): boolean {
  const qty = Math.max(0, Math.trunc(Number(ammo?.quantity ?? ammo?.system?.quantity ?? 0) || 0));
  const usesMax = Number(ammo?.system?.uses?.max ?? 0) || 0;
  const usesVal = usesMax > 1 ? Math.max(0, Math.trunc(Number(ammo?.system?.uses?.value ?? usesMax) || 0)) : qty;
  return qty > 1 || (usesMax <= 1 && qty > 0) || (usesMax > 1 && usesVal > 0);
}

export function compatibleAmmoForWeapon(actor: Any, weapon: Any): Any[] {
  if (!actor || !weapon) return [];
  const items: Any[] = actor.inventory?.contents ?? [];
  return items.filter((item) => {
    if (item.type !== 'ammo') return false;
    if (item.system?.equipped?.carryType === 'dropped') return false;
    if (ammoRemainingCount(item) <= 0) return false;
    return ammoItemMatchesWeapon(item, weapon);
  });
}

export function weaponAmmoControl(
  actor: Any,
  weapon: Any,
  mode: AmmoReloadMode,
): WeaponAmmoControlView | null {
  if (!mode.enabled || !weaponUsesAmmo(weapon)) return null;
  const reload = weaponReloadValue(weapon);
  const repeating = isRepeatingWeapon(weapon);
  const capacity = weaponCapacity(weapon);
  const loaded = weaponLoadedChambers(weapon);
  const unloaded = repeating
    ? Boolean(weapon.flags?.lodge?.unloaded)
    : capacity > 1
      ? loaded <= 0
      : reload >= 1
        ? Boolean(weapon.flags?.lodge?.unloaded)
        : false;
  const matches = compatibleAmmoForWeapon(actor, weapon);
  const options: AmmoOptionView[] = matches.map((ammo) => {
    const usesMax = Number(ammo.system?.uses?.max ?? 0) || 0;
    const usesVal = usesMax > 1 ? Math.max(0, Math.trunc(Number(ammo.system?.uses?.value ?? usesMax) || 0)) : 0;
    const identified = ammo.isIdentified !== false;
    const special = isSpecialAmmo(ammo);
    return {
      id: String(ammo.id),
      name: String(ammo.name ?? 'Боеприпасы'),
      quantity: Math.max(0, Math.trunc(Number(ammo.quantity ?? ammo.system?.quantity ?? 0) || 0)),
      uses: usesMax > 1 ? { value: usesVal, max: usesMax } : null,
      special,
      uuid:
        identified && typeof (ammo.sourceId ?? ammo._stats?.compendiumSource) === 'string'
          ? String(ammo.sourceId ?? ammo._stats?.compendiumSource)
          : null,
    };
  });
  const savedId = typeof weapon.flags?.lodge?.selectedAmmoId === 'string' ? weapon.flags.lodge.selectedAmmoId : null;
  const selectedAmmoId = savedId && options.some((o) => o.id === savedId) ? savedId : (options[0]?.id ?? null);
  return {
    reload,
    unloaded,
    strict: mode.strict,
    selectedAmmoId,
    options,
    ...(capacity > 1 ? { capacity, loaded } : {}),
    ...(repeating ? { repeating: true, ...(unloaded ? { needsMagazineSwap: true } : {}) } : {}),
  };
}

export function selectedAmmoItem(actor: Any, weapon: Any): Any | null {
  const matches = compatibleAmmoForWeapon(actor, weapon);
  if (!matches.length) return null;
  const savedId = typeof weapon.flags?.lodge?.selectedAmmoId === 'string' ? weapon.flags.lodge.selectedAmmoId : null;
  if (savedId) {
    const found = matches.find((a) => String(a.id) === savedId);
    if (found) return found;
  }
  return matches[0] ?? null;
}

/** Списывает 1 боеприпас (учитывая многозарядные магазины). Возвращает сведения для журнала. */
export async function spendOneAmmo(
  _actor: Any,
  ammo: Any,
  opts: { isRepeating?: boolean } = {},
): Promise<{
  name: string;
  remaining: number;
  special: boolean;
  uuid: string | null;
  itemId: string | null;
  deleted: boolean;
  magazineEmpty?: boolean;
}> {
  const name = String(ammo.name ?? 'Боеприпасы');
  const identified = ammo.isIdentified !== false;
  const special = isSpecialAmmo(ammo);
  const uuid =
    identified && typeof (ammo.sourceId ?? ammo._stats?.compendiumSource) === 'string'
      ? String(ammo.sourceId ?? ammo._stats?.compendiumSource)
      : null;
  const itemId = String(ammo.id);
  const qty = Math.max(0, Math.trunc(Number(ammo.quantity ?? ammo.system?.quantity ?? 1) || 0));
  const usesMax = Number(ammo.system?.uses?.max ?? 0) || 0;

  if (usesMax > 1) {
    const curVal =
      ammo?.flags?.lodge?.emptyMagazine === true
        ? 0
        : Math.max(0, Math.trunc(Number(ammo.system?.uses?.value ?? usesMax) || 0));
    if (curVal <= 0) {
      // Предыдущий магазин уже был пуст (повторяющееся оружие ожидало перезарядку).
      if (qty > 1) {
        await ammo.update({
          'system.quantity': qty - 1,
          'system.uses.value': usesMax - 1,
          'flags.lodge.-=emptyMagazine': null,
        });
        return {
          name,
          remaining: (qty - 1) * usesMax - 1,
          special,
          uuid,
          itemId,
          deleted: false,
          magazineEmpty: false,
        };
      }
      if (ammo.system?.uses?.autoDestroy !== false) {
        await ammo.delete();
        return { name, remaining: 0, special, uuid, itemId: null, deleted: true, magazineEmpty: true };
      }
      return { name, remaining: 0, special, uuid, itemId, deleted: false, magazineEmpty: true };
    }
    const nextVal = curVal - 1;
    if (nextVal <= 0) {
      if (opts.isRepeating) {
        // По правилам PF2e у repeating-оружия на 0 зарядов требуется сменить магазин вручную («Перезарядить»).
        // Снимаем autoDestroy и ставим emptyMagazine, так как PF2e 8.7.0 не даёт опустить system.uses.value ниже 1.
        await ammo.update({
          'system.uses.value': 0,
          'system.uses.autoDestroy': false,
          'flags.lodge.emptyMagazine': true,
        });
        return {
          name,
          remaining: (qty - 1) * usesMax,
          special,
          uuid,
          itemId,
          deleted: false,
          magazineEmpty: true,
        };
      }
      if (qty > 1) {
        await ammo.update({ 'system.quantity': qty - 1, 'system.uses.value': usesMax });
        return { name, remaining: (qty - 1) * usesMax, special, uuid, itemId, deleted: false };
      }
      if (ammo.system?.uses?.autoDestroy !== false) {
        await ammo.delete();
        return { name, remaining: 0, special, uuid, itemId: null, deleted: true };
      }
      await ammo.update({ 'system.uses.value': 0, 'system.uses.autoDestroy': false });
      return { name, remaining: 0, special, uuid, itemId, deleted: false };
    }
    await ammo.update({ 'system.uses.value': nextVal });
    return { name, remaining: (qty - 1) * usesMax + nextVal, special, uuid, itemId, deleted: false };
  }

  if (qty <= 1) {
    await ammo.delete();
    return { name, remaining: 0, special, uuid, itemId: null, deleted: true };
  }
  await ammo.update({ 'system.quantity': qty - 1 });
  return { name, remaining: qty - 1, special, uuid, itemId, deleted: false };
}

/** Заменяет пустой магазин repeating-оружия на следующий (и возвращает сведения для журнала). */
export async function swapRepeatingMagazine(
  actor: Any,
  weapon: Any,
): Promise<{ swapped: boolean; note: string }> {
  const selectedId = typeof weapon?.flags?.lodge?.selectedAmmoId === 'string' ? weapon.flags.lodge.selectedAmmoId : null;
  const rawLoaded = selectedId ? actor?.items?.get?.(selectedId) : null;
  const loadedMag =
    rawLoaded && rawLoaded.type === 'ammo' && ammoItemMatchesWeapon(rawLoaded, weapon) ? rawLoaded : null;

  if (loadedMag) {
    const usesMax = Number(loadedMag.system?.uses?.max ?? 0) || 0;
    const isEmptyFlag = loadedMag?.flags?.lodge?.emptyMagazine === true;
    const usesVal =
      isEmptyFlag
        ? 0
        : usesMax > 1
          ? Math.max(0, Math.trunc(Number(loadedMag.system?.uses?.value ?? usesMax) || 0))
          : 0;
    const qty = Math.max(0, Math.trunc(Number(loadedMag.quantity ?? loadedMag.system?.quantity ?? 0) || 0));
    if (usesMax > 1 && usesVal <= 0) {
      if (qty > 1) {
        await loadedMag.update({
          'system.quantity': qty - 1,
          'system.uses.value': usesMax,
          'flags.lodge.-=emptyMagazine': null,
        });
        return {
          swapped: true,
          note: `Перезаряжен новый магазин «${loadedMag.name}» (${usesMax}/${usesMax}, осталось магазинов: ${qty - 1})`,
        };
      }
      // Последний магазин в этой стопке опустел — извлекаем его и ищем отдельный запасной предмет-магазин.
      const emptyId = String(loadedMag.id);
      const emptyName = String(loadedMag.name);
      await loadedMag.delete();
      const nextMag = compatibleAmmoForWeapon(actor, weapon).find((it) => String(it.id) !== emptyId) ?? null;
      if (nextMag) {
        await weapon.update({ 'flags.lodge.selectedAmmoId': String(nextMag.id) });
        const nMax = Number(nextMag.system?.uses?.max ?? 0) || 0;
        const nVal = nMax > 1 ? Math.max(0, Math.trunc(Number(nextMag.system?.uses?.value ?? nMax) || 0)) : 1;
        return {
          swapped: true,
          note: `Пустой магазин «${emptyName}» извлечён, вставлен «${nextMag.name}» (${nVal}/${nMax || 1})`,
        };
      }
      await weapon.update({ 'flags.lodge.-=selectedAmmoId': null });
      return { swapped: false, note: `Пустой магазин «${emptyName}» извлечён (запасных больше нет)` };
    }
    return { swapped: true, note: `Перезаряжено: «${weapon.name}»` };
  }

  const reserve = selectedAmmoItem(actor, weapon);
  if (!reserve) {
    return { swapped: false, note: `У «${weapon.name}» нет запасных магазинов` };
  }
  await weapon.update({ 'flags.lodge.selectedAmmoId': String(reserve.id) });
  return { swapped: true, note: `Перезаряжено: «${weapon.name}» («${reserve.name}»)` };
}
