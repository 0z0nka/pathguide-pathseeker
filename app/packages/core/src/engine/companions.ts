/**
 * Спутники персонажа строго по правилам PF2e :
 *  - Зверь-компаньон (Animal Companion)
 *  - Конструкт-компаньон (Construct Companion)
 *  - Эйдолон Призывателя (Eidolon, общее здоровье с хозяином + воплощение/отзыв)
 *  - Фамильяр (Familiar, системный тип 'familiar' + Особые фамильяры)
 *
 * Все связанные спутники хранят ссылку на хозяина в flags.lodge.companion,
 * автоматически повышают уровень вслед за хозяином и участвуют в бою, карте и телефоне.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

export type CompanionKind = 'animal' | 'construct' | 'eidolon' | 'familiar' | 'summon';
export type CompanionStage = 'young' | 'mature' | 'nimble' | 'savage' | 'indomitable' | 'advanced' | 'incredible' | 'paragon' | 'standard';

export interface CompanionLinkFlag {
  kind: CompanionKind;
  masterId: string;
  subtypeUuid: string | null;
  specificUuid?: string | null;
  stage: CompanionStage;
  manifested?: boolean;
  abilityUuids?: string[];
  summonSpellId?: string;
  summonSpellName?: string;
  summonRank?: number;
}

export interface CompanionView {
  id: string;
  name: string;
  kind: CompanionKind;
  kindLabel: string;
  img: string | null;
  level: number;
  hp: { value: number; max: number } | null;
  ac: number | null;
  stage: CompanionStage;
  stageLabel: string;
  subtypeUuid: string | null;
  specificUuid: string | null;
  manifested: boolean;
  abilities: { itemId: string; uuid: string | null; name: string }[];
  masterId: string;
}

export const ANIMAL_CLASS_UUID = 'Compendium.pf2e-animal-companions.AC-Features.Item.KKOgokqHa7RjVDN6';
export const CONSTRUCT_CLASS_UUID = 'Compendium.pf2e-animal-companions.AC-Features.Item.OJePkZgnguu5Z8cA';
export const CONSTRUCT_ANCESTRY_UUID = 'Compendium.pf2e-animal-companions.AC-Construct-Companions.Item.JG6DlMcAdHpL2Hr7';
export const EIDOLON_CLASS_UUID = 'Compendium.pf2e-animal-companions.AC-Features.Item.xPn27nNxcLOByTXJ';

export const ANIMAL_STAGE_FEATS: Partial<Record<CompanionStage, string>> = {
  mature: 'Compendium.pf2e-animal-companions.AC-Feats.Item.K3c8ztEUX27RHeZe',
  nimble: 'Compendium.pf2e-animal-companions.AC-Feats.Item.89eT819I4MYWndcu',
  savage: 'Compendium.pf2e-animal-companions.AC-Feats.Item.h262IUT47dLqZLFZ',
  indomitable: 'Compendium.pf2e-animal-companions.AC-Feats.Item.u9dXZwKANlsC9MDM',
};

export const CONSTRUCT_STAGE_FEATS: Partial<Record<CompanionStage, string>> = {
  advanced: 'Compendium.pf2e-animal-companions.AC-Construct-Companions.Item.5v2Kj6Jh2YYGaSQq',
  incredible: 'Compendium.pf2e-animal-companions.AC-Construct-Companions.Item.f9ydomcD8DnSEXYV',
  paragon: 'Compendium.pf2e-animal-companions.AC-Construct-Companions.Item.B3XfI8hQKdr7WG4R',
};

export const COMPANION_KIND_LABELS: Record<CompanionKind, string> = {
  animal: 'Зверь-компаньон',
  construct: 'Конструкт-компаньон',
  eidolon: 'Эйдолон',
  familiar: 'Фамильяр',
  summon: 'Призыв',
};

export const COMPANION_STAGE_LABELS: Record<CompanionStage, string> = {
  standard: 'Обычный',
  young: 'Молодой',
  mature: 'Взрослый',
  nimble: 'Проворный',
  savage: 'Свирепый',
  indomitable: 'Неукротимый',
  advanced: 'Продвинутый',
  incredible: 'Невероятный',
  paragon: 'Образцовый',
};

export function companionLinkOf(actor: Any): CompanionLinkFlag | null {
  const flag = actor?.flags?.lodge?.companion ?? actor?._source?.flags?.lodge?.companion;
  if (!flag || typeof flag !== 'object') return null;
  if (!['animal', 'construct', 'eidolon', 'familiar', 'summon'].includes(flag.kind)) return null;
  if (typeof flag.masterId !== 'string' || !flag.masterId) return null;
  return {
    kind: flag.kind,
    masterId: flag.masterId,
    subtypeUuid: typeof flag.subtypeUuid === 'string' ? flag.subtypeUuid : null,
    specificUuid: typeof flag.specificUuid === 'string' ? flag.specificUuid : null,
    stage: (flag.stage as CompanionStage) ?? 'standard',
    manifested: flag.manifested !== false,
    abilityUuids: Array.isArray(flag.abilityUuids) ? flag.abilityUuids.filter((u: unknown): u is string => typeof u === 'string') : [],
    ...(typeof flag.summonSpellId === 'string' ? { summonSpellId: flag.summonSpellId } : {}),
    ...(typeof flag.summonSpellName === 'string' ? { summonSpellName: flag.summonSpellName } : {}),
    ...(typeof flag.summonRank === 'number' ? { summonRank: flag.summonRank } : {}),
  };
}

export function listMasterCompanions(actors: Any[], masterId: string): CompanionView[] {
  const out: CompanionView[] = [];
  for (const actor of actors) {
    const link = companionLinkOf(actor);
    if (!link || link.masterId !== masterId) continue;
    const hp = actor.system?.attributes?.hp;
    const ac = actor.system?.attributes?.ac?.value;
    const abilities: { itemId: string; uuid: string | null; name: string }[] = [];
    for (const item of actor.items?.values?.() ?? []) {
      const srcUuid = item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? null;
      if (
        actor.type === 'familiar' ||
        (srcUuid &&
          (srcUuid.includes('AC-Feats') ||
            srcUuid.includes('AC-Construct-Breakthroughs') ||
            srcUuid.includes('AC-Evolution-Feats') ||
            srcUuid.includes('familiar-abilities') ||
            srcUuid.includes('specific-familiars')))
      ) {
        abilities.push({ itemId: item.id, uuid: srcUuid, name: String(item.name) });
      }
    }
    out.push({
      id: actor.id,
      name: String(actor.name),
      kind: link.kind,
      kindLabel: COMPANION_KIND_LABELS[link.kind],
      img: typeof actor.img === 'string' ? actor.img : null,
      level: Number(actor.level ?? actor.system?.details?.level?.value ?? 1) || 1,
      hp: hp && typeof hp.max === 'number' ? { value: Number(hp.value) || 0, max: Number(hp.max) || 0 } : null,
      ac: typeof ac === 'number' ? ac : null,
      stage: link.stage,
      stageLabel: COMPANION_STAGE_LABELS[link.stage] ?? link.stage,
      subtypeUuid: link.subtypeUuid,
      specificUuid: link.specificUuid ?? null,
      manifested: link.manifested !== false,
      abilities,
      masterId,
    });
  }
  return out;
}

/**
 * Возвращает накопительную цепочку UUID черт стадий развития спутника по правилам PF2e:
 *  - Зверь: mature -> mature + nimble/savage/indomitable (иначе при смене теряются размер и 2-я кость урона);
 *  - Конструкт: advanced -> advanced + incredible -> advanced + incredible + paragon.
 */
function stageFeatUuidsFor(kind: CompanionKind, stage: CompanionStage): string[] {
  if (kind === 'animal') {
    const stages: CompanionStage[] =
      stage === 'mature'
        ? ['mature']
        : stage === 'nimble' || stage === 'savage' || stage === 'indomitable'
          ? ['mature', stage]
          : [];
    return stages.map((s) => ANIMAL_STAGE_FEATS[s]).filter((u): u is string => Boolean(u));
  }
  if (kind === 'construct') {
    const stages: CompanionStage[] =
      stage === 'advanced'
        ? ['advanced']
        : stage === 'incredible'
          ? ['advanced', 'incredible']
          : stage === 'paragon'
            ? ['advanced', 'incredible', 'paragon']
            : [];
    return stages.map((s) => CONSTRUCT_STAGE_FEATS[s]).filter((u): u is string => Boolean(u));
  }
  return [];
}

async function fetchCompendiumSource(uuid: string): Promise<Json | null> {
  const doc = await G.fromUuid(uuid);
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? (doc.toObject() as Json) : structuredClone(doc);
  delete src['_id'];
  src['_stats'] = { ...((src['_stats'] as Json | undefined) ?? {}), compendiumSource: uuid };
  return src;
}

export async function createCompanionActor(
  world: Any,
  master: Any,
  options: {
    kind: CompanionKind;
    name?: string;
    subtypeUuid?: string | null;
    specificUuid?: string | null;
    stage?: CompanionStage;
    abilityUuids?: string[];
  },
): Promise<Any> {
  const Actor = world.CONFIG.Actor.documentClass;
  const masterLevel = Math.max(1, Number(master.level ?? master.system?.details?.level?.value ?? 1) || 1);
  const alliance = master.system?.details?.alliance ?? master.alliance ?? 'party';
  const kind = options.kind;
  const stage: CompanionStage = options.stage ?? (kind === 'animal' || kind === 'construct' ? 'young' : 'standard');
  const defaultName = options.name?.trim() || COMPANION_KIND_LABELS[kind];
  const abilityUuids = [...new Set((options.abilityUuids ?? []).filter(Boolean))];

  if (kind === 'familiar') {
    const link: CompanionLinkFlag = {
      kind: 'familiar',
      masterId: master.id,
      subtypeUuid: null,
      specificUuid: options.specificUuid ?? null,
      stage: 'standard',
      abilityUuids,
    };
    const familiar = await Actor.create({
      name: defaultName,
      type: 'familiar',
      img: 'systems/pf2e/icons/default-icons/familiar.svg',
      system: {
        master: { id: master.id, ability: 'int' },
        details: { alliance },
      },
      prototypeToken: { name: defaultName, texture: { src: 'systems/pf2e/icons/default-icons/familiar.svg' } },
      flags: { lodge: { companion: link } },
    });
    if (!familiar) throw new Error('Фамильяр не создался');
    const sources: Json[] = [];
    if (options.specificUuid) {
      const spec = await fetchCompendiumSource(options.specificUuid);
      if (spec) {
        if (!options.name?.trim() && typeof spec['name'] === 'string') {
          await familiar.update({ name: spec['name'], 'prototypeToken.name': spec['name'] });
        }
        sources.push(spec);
      }
    }
    for (const u of abilityUuids) {
      const src = await fetchCompendiumSource(u);
      if (src) sources.push(src);
    }
    if (sources.length) await familiar.createEmbeddedDocuments('Item', sources);
    familiar.reset?.();
    const famMax = Number(familiar.system?.attributes?.hp?.max ?? 0) || 0;
    const famHp = Number(familiar.system?.attributes?.hp?.value ?? 0) || 0;
    if (famMax > 0 && famHp < famMax) await familiar.update({ 'system.attributes.hp.value': famMax });
    return familiar;
  }

  const subtypeUuid = kind === 'construct' ? (options.subtypeUuid ?? CONSTRUCT_ANCESTRY_UUID) : (options.subtypeUuid ?? null);
  const classUuid = kind === 'animal' ? ANIMAL_CLASS_UUID : kind === 'construct' ? CONSTRUCT_CLASS_UUID : EIDOLON_CLASS_UUID;
  const link: CompanionLinkFlag = {
    kind,
    masterId: master.id,
    subtypeUuid,
    stage,
    manifested: kind === 'eidolon' ? true : undefined,
    abilityUuids,
  };

  const companion = await Actor.create({
    name: defaultName,
    type: 'character',
    img: 'systems/pf2e/icons/default-icons/character.svg',
    system: {
      details: { level: { value: masterLevel }, alliance },
      resources: { heroPoints: { value: 0, max: 0 } },
    },
    prototypeToken: { name: defaultName, texture: { src: 'systems/pf2e/icons/default-icons/character.svg' } },
    flags: { lodge: { companion: link } },
  });
  if (!companion) throw new Error('Спутник не создался');

  const toAdd: Json[] = [];
  if (subtypeUuid) {
    const anc = await fetchCompendiumSource(subtypeUuid);
    if (anc) {
      if (!options.name?.trim() && typeof anc['name'] === 'string') {
        await companion.update({ name: anc['name'], 'prototypeToken.name': anc['name'] });
      }
      toAdd.push(anc);
    }
  }
  const cls = await fetchCompendiumSource(classUuid);
  if (cls) toAdd.push(cls);

  for (const stageFeatUuid of stageFeatUuidsFor(kind, stage)) {
    const stageDoc = await fetchCompendiumSource(stageFeatUuid);
    if (stageDoc) toAdd.push(stageDoc);
  }
  for (const u of abilityUuids) {
    const src = await fetchCompendiumSource(u);
    if (src) toAdd.push(src);
  }
  if (toAdd.length) {
    // Создаём по одному/пачкой без авто-вопросов, сохраняя детерминированность
    await companion.createEmbeddedDocuments('Item', toAdd);
  }

  // Эйдолон делит пул здоровья с хозяином (Призывателем)
  if (kind === 'eidolon') {
    await syncEidolonMaxHp(companion, master);
    const masterHp = master.system?.attributes?.hp;
    const compMax = Number(companion.system?.attributes?.hp?.max ?? 0) || 0;
    const syncedVal = masterHp ? Math.max(0, Math.min(compMax || Number(masterHp.max) || 999, Number(masterHp.value) || 0)) : compMax;
    await companion.update({
      'system.attributes.hp.value': syncedVal,
      'system.attributes.hp.temp': Number(masterHp?.temp ?? 0) || 0,
    });
  } else {
    const compMax = Number(companion.system?.attributes?.hp?.max ?? 0) || 0;
    if (compMax > 0) await companion.update({ 'system.attributes.hp.value': compMax });
  }

  return companion;
}

export async function setCompanionStage(companion: Any, stage: CompanionStage): Promise<void> {
  const link = companionLinkOf(companion);
  if (!link || (link.kind !== 'animal' && link.kind !== 'construct')) return;
  const oldMax = Number(companion.system?.attributes?.hp?.max ?? 0) || 0;
  const oldHp = Number(companion.system?.attributes?.hp?.value ?? 0) || 0;
  const featMap = link.kind === 'animal' ? ANIMAL_STAGE_FEATS : CONSTRUCT_STAGE_FEATS;
  const allStageUuids = new Set(Object.values(featMap).filter((u): u is string => Boolean(u)));
  const removeIds: string[] = [];
  for (const item of companion.items?.values?.() ?? []) {
    const src = item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
    if (typeof src === 'string' && allStageUuids.has(src)) removeIds.push(item.id);
  }
  if (removeIds.length) await companion.deleteEmbeddedDocuments('Item', removeIds);
  const sources: Json[] = [];
  for (const uuid of stageFeatUuidsFor(link.kind, stage)) {
    const src = await fetchCompendiumSource(uuid);
    if (src) sources.push(src);
  }
  if (sources.length) await companion.createEmbeddedDocuments('Item', sources);
  await companion.update({ 'flags.lodge.companion.stage': stage });
  const newMax = Number(companion.system?.attributes?.hp?.max ?? 0) || 0;
  if (newMax > 0 && newMax !== oldMax) {
    const delta = Math.max(0, newMax - oldMax);
    const nextHp = oldHp > 0 ? Math.min(newMax, oldHp + delta) : Math.min(newMax, oldHp);
    if (nextHp !== oldHp) await companion.update({ 'system.attributes.hp.value': nextHp });
  }
}

export async function toggleCompanionAbility(companion: Any, uuid: string, enabled: boolean): Promise<void> {
  const link = companionLinkOf(companion);
  if (!link) return;
  const current = new Set(link.abilityUuids ?? []);
  if (enabled) {
    const existing = [...(companion.items?.values?.() ?? [])].find((item: Any) => (item._stats?.compendiumSource ?? item.flags?.core?.sourceId) === uuid);
    if (!existing) {
      const src = await fetchCompendiumSource(uuid);
      if (!src) throw new Error('Способность не найдена в библиотеке');
      await companion.createEmbeddedDocuments('Item', [src]);
    }
    current.add(uuid);
  } else {
    const toRemove = [...(companion.items?.values?.() ?? [])]
      .filter((item: Any) => (item._stats?.compendiumSource ?? item.flags?.core?.sourceId) === uuid)
      .map((item: Any) => item.id);
    if (toRemove.length) await companion.deleteEmbeddedDocuments('Item', toRemove);
    current.delete(uuid);
  }
  await companion.update({ 'flags.lodge.companion.abilityUuids': [...current] });
}

export async function setCompanionSubtype(companion: Any, uuid: string): Promise<void> {
  const link = companionLinkOf(companion);
  if (!link || link.kind === 'familiar') return;
  const oldIds = [...(companion.items?.values?.() ?? [])].filter((item: Any) => item.type === 'ancestry').map((item: Any) => item.id);
  if (oldIds.length) await companion.deleteEmbeddedDocuments('Item', oldIds);
  const src = await fetchCompendiumSource(uuid);
  if (!src) throw new Error('Вид спутника не найден в библиотеке');
  await companion.createEmbeddedDocuments('Item', [src]);
  await companion.update({ 'flags.lodge.companion.subtypeUuid': uuid });
}

export async function toggleEidolonManifest(companion: Any, manifested: boolean): Promise<void> {
  const link = companionLinkOf(companion);
  if (!link || link.kind !== 'eidolon') throw new Error('Воплощение доступно только для эйдолона');
  await companion.update({ 'flags.lodge.companion.manifested': manifested });
}

/** Выравнивает максимум ОЗ эйдолона по максимуму ОЗ его Призывателя (единый пул ОЗ PF2e Secrets of Magic). */
export async function syncEidolonMaxHp(eidolon: Any, master: Any): Promise<void> {
  const masterMax = Math.max(1, Number(master?.system?.attributes?.hp?.max ?? 0) || 0);
  const existing = [...(eidolon.items?.values?.() ?? [])].find((item: Any) => item.flags?.lodge?.eidolonSharedHp === true);
  const prevDelta = Number(existing?.system?.rules?.[0]?.value ?? 0) || 0;
  const currentMax = Number(eidolon?.system?.attributes?.hp?.max ?? 0) || 0;
  const baseMax = currentMax - prevDelta;
  const delta = masterMax - baseMax;
  if (existing) {
    if (prevDelta !== delta) {
      await eidolon.updateEmbeddedDocuments('Item', [{ _id: existing.id, 'system.rules': [{ key: 'FlatModifier', selector: 'hp', type: 'untyped', value: delta }] }]);
    }
  } else if (delta !== 0) {
    await eidolon.createEmbeddedDocuments('Item', [
      {
        name: 'Единое здоровье Призывателя',
        type: 'feat',
        img: 'systems/pf2e/icons/default-icons/feat.svg',
        system: {
          category: 'classfeature',
          actionType: { value: 'passive' },
          traits: { value: [] },
          rules: [{ key: 'FlatModifier', selector: 'hp', type: 'untyped', value: delta }],
        },
        flags: { lodge: { eidolonSharedHp: true } },
      },
    ]);
  }
}

/** Автоматически обновляет уровень всех спутников при смене уровня хозяина. */
export async function syncCompanionsLevel(actors: Any[], master: Any): Promise<void> {
  const masterLevel = Math.max(1, Number(master.level ?? master.system?.details?.level?.value ?? 1) || 1);
  for (const actor of actors) {
    const link = companionLinkOf(actor);
    if (!link || link.masterId !== master.id) continue;
    if (actor.type === 'familiar') {
      actor.reset?.();
      continue;
    }
    const cur = Number(actor.system?.details?.level?.value ?? 1) || 1;
    if (cur !== masterLevel) {
      await actor.update({ 'system.details.level.value': masterLevel });
    }
    if (link.kind === 'eidolon') {
      await syncEidolonMaxHp(actor, master);
    }
  }
}

/** Автоматически выдаваемые чертами/классом фамильяры (если ещё нет фамильяра и не удалён вручную). */
const FAMILIAR_GRANTING_SLUGS = new Set([
  'familiar',
  'leshy-familiar',
  'familiar-master-dedication',
  'familiar-witch',
  'familiar-sage-dedication',
  'witch-dedication',
  'alchemical-familiar',
  'elemental-familiar',
  'construct-familiar',
]);

/** Упаковывает всех спутников хозяина в массив сырых документов (для сохранения в базе телефона и синхронизации). */
export function packOwnedCompanions(actors: Any[], masterId: string): Json[] {
  const packed: Json[] = [];
  for (const actor of actors) {
    const link = companionLinkOf(actor);
    if (!link || link.masterId !== masterId) continue;
    const raw = typeof actor.toObject === 'function' ? (structuredClone(actor.toObject()) as Json) : structuredClone(actor as Json);
    const flags = (raw['flags'] ?? {}) as Json;
    const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
    delete lodge['ownedCompanions'];
    raw['flags'] = { ...flags, lodge };
    packed.push(raw);
  }
  return packed;
}

/** Распаковывает спутников из flags.lodge.ownedCompanions хозяина, если их ещё нет в мире. */
export async function unpackOwnedCompanions(world: Any, actors: Any[], master: Any): Promise<string[]> {
  const rawList = master?.flags?.lodge?.ownedCompanions;
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const Actor = world.CONFIG.Actor.documentClass;
  const createdIds: string[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const data = structuredClone(entry) as Json;
    const flags = (data['flags'] ?? {}) as Json;
    const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
    const comp = { ...((lodge['companion'] as Json | undefined) ?? {}) };
    const kind = String(comp['kind'] ?? 'familiar');
    const name = String(data['name'] ?? '');
    const id = typeof data['_id'] === 'string' ? data['_id'] : '';
    const duplicate = actors.some(
      (a) =>
        (id && a.id === id) ||
        (companionLinkOf(a)?.masterId === master.id && companionLinkOf(a)?.kind === kind && String(a.name) === name),
    );
    if (duplicate) continue;
    comp['masterId'] = master.id;
    lodge['companion'] = comp;
    delete lodge['ownedCompanions'];
    data['flags'] = { ...flags, lodge };
    if (data['type'] === 'familiar' && data['system'] && typeof data['system'] === 'object') {
      const sys = data['system'] as Json;
      sys['master'] = { ...((sys['master'] as Json | undefined) ?? {}), id: master.id };
    }
    const keepId = Boolean(id && !world.game.actors.has(id));
    if (!keepId) delete data['_id'];
    const created = await Actor.create(data, { keepId });
    if (created) {
      actors.push(created);
      createdIds.push(String(created.id));
    }
  }
  return createdIds;
}

/**
 * Если у персонажа есть черта или класс, выдающий фамильяра,
 * но ни одного фамильяра в списке нет (импорт до 0.1.3 / несозданный питомец), создаёт его автоматически.
 */
export async function ensureGrantedCompanions(world: Any, actors: Any[], master: Any): Promise<string[]> {
  if (!master || master.type !== 'character') return [];
  if (master.flags?.lodge?.noAutoFamiliar === true) return [];
  const hasFamiliar = actors.some((a) => {
    const link = companionLinkOf(a);
    return Boolean(link && link.masterId === master.id && link.kind === 'familiar');
  });
  if (hasFamiliar) return [];
  const items: Any[] = master.items?.contents ?? [...(master.items?.values?.() ?? [])];
  const familiarFeat = items.find((item) => {
    const slug = String(item.slug ?? item.system?.slug ?? '').toLowerCase();
    return (item.type === 'feat' || item.type === 'class') && (FAMILIAR_GRANTING_SLUGS.has(slug) || slug === 'witch');
  });
  if (!familiarFeat) return [];
  const slug = String(familiarFeat.slug ?? familiarFeat.system?.slug ?? '').toLowerCase();
  const name = slug === 'leshy-familiar' ? 'Фамильяр леший' : 'Фамильяр';
  const created = await createCompanionActor(world, master, { kind: 'familiar', name });
  actors.push(created);
  return [String(created.id)];
}

/**
 * Общее здоровье Призывателя и Эйдолона (PF2e Secrets of Magic):
 * любое изменение ОЗ/врем. ОЗ на одном зеркально обновляет другого.
 */
export async function syncEidolonHp(actors: Any[], changedActor: Any): Promise<void> {
  const hp = changedActor?.system?.attributes?.hp;
  if (!hp) return;
  const val = Math.max(0, Number(hp.value) || 0);
  const temp = Math.max(0, Number(hp.temp) || 0);
  const link = companionLinkOf(changedActor);

  if (link?.kind === 'eidolon') {
    const master = actors.find((a) => a.id === link.masterId);
    const mHp = master?.system?.attributes?.hp;
    if (master && mHp) {
      const mMax = Number(mHp.max) || val;
      const targetVal = Math.max(0, Math.min(mMax, val));
      if (Number(mHp.value) !== targetVal || Number(mHp.temp) !== temp) {
        await master.update({ 'system.attributes.hp.value': targetVal, 'system.attributes.hp.temp': temp });
      }
    }
    return;
  }

  for (const actor of actors) {
    const cLink = companionLinkOf(actor);
    if (!cLink || cLink.kind !== 'eidolon' || cLink.masterId !== changedActor.id) continue;
    await syncEidolonMaxHp(actor, changedActor);
    const eHp = actor.system?.attributes?.hp;
    if (!eHp) continue;
    const eMax = Number(eHp.max) || val;
    const targetVal = Math.max(0, Math.min(eMax, val));
    if (Number(eHp.value) !== targetVal || Number(eHp.temp) !== temp) {
      await actor.update({ 'system.attributes.hp.value': targetVal, 'system.attributes.hp.temp': temp });
    }
  }
}
