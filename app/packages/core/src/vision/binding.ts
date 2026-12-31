import type { DetectedHeroPad, DetectedToken, FrameAnalysisResult } from './detector.ts';
import type { CameraBinding } from './tracker.ts';

export const DEFAULT_GROUP_PRIORITY: readonly string[] = [
  'skull',
  'ghoul',
  'wolf',
  'spider',
  'blades',
  'staff',
  'horns',
  'shield',
  'star',
];

export interface BindingPrefs {
  groupPriority: string[];
  crownToBoss: boolean;
}

export const DEFAULT_BINDING_PREFS: BindingPrefs = {
  groupPriority: [...DEFAULT_GROUP_PRIORITY],
  crownToBoss: true,
};

export interface BindableActor {
  id: string;
  name: string;
  type: string;
  alliance: string | null;
  level: number;
  line: string;
}

export interface EnemyCluster {
  key: string;
  baseName: string;
  actors: (BindableActor & { copyNumber: number | null })[];
  count: number;
  maxLevel: number;
  isBossCandidate: boolean;
}

export interface DetectedTokenGroup {
  group: string;
  label: string;
  tokens: DetectedToken[];
}

export interface SuggestedBindingsResult {
  /** Найденные группы вражеских/нейтральных жетонов (например: Черепа, Гули, Корона). */
  enemyGroups: DetectedTokenGroup[];
  /** Предложенная пара groupKey → enemyClusterKey (или ''). */
  groupAssignments: Record<string, string>;
  /** Классовые жетоны героев, найденные на столе. */
  classTokens: DetectedToken[];
  /** Цветные подложки миниатюр героев, найденные на столе. */
  heroPads: DetectedHeroPad[];
  /** Итоговые привязки sourceKey → actorId. */
  bindings: Record<string, string>;
  /** Кластеры врагов встречи (или NPC кампании, если встречи нет). */
  enemyClusters: EnemyCluster[];
}

const GROUP_TITLES: Record<string, string> = {
  skull: 'Черепа',
  ghoul: 'Гули',
  crown: 'Корона босса',
  wolf: 'Волки',
  spider: 'Пауки',
  blades: 'Клинки',
  staff: 'Посохи',
  horns: 'Рога',
  shield: 'Щиты',
  star: 'Звёзды',
};

export function tokenGroupTitle(group: string): string {
  return GROUP_TITLES[group] ?? group;
}

/** Разделяет имя вида «Гоблин-воин 3» или «Гуль #2» на базовое имя и номер копии. */
export function parseEnemyCopy(name: string): { baseName: string; copyNumber: number | null } {
  const trimmed = name.trim();
  const match = /^(.*?)\s+#?(\d+)$/.exec(trimmed);
  if (!match) return { baseName: trimmed, copyNumber: null };
  return { baseName: match[1]!.trim() || trimmed, copyNumber: Number.parseInt(match[2]!, 10) };
}

/** Группирует врагов текущей встречи (или всех враждебных NPC кампании, если бой ещё не создан). */
export function clusterEnemies(
  actors: readonly BindableActor[],
  encounterActorIds: readonly string[],
): EnemyCluster[] {
  const inEnc = new Set(encounterActorIds);
  const encEnemies = actors.filter(
    (a) => inEnc.has(a.id) && (a.type === 'npc' || a.alliance === 'opposition'),
  );
  const pool =
    encEnemies.length > 0
      ? encEnemies
      : actors.filter((a) => a.type === 'npc' || a.alliance === 'opposition');

  const map = new Map<string, (BindableActor & { copyNumber: number | null })[]>();
  for (const actor of pool) {
    const { baseName, copyNumber } = parseEnemyCopy(actor.name);
    const key = baseName.toLowerCase().replace(/ё/g, 'е');
    const arr = map.get(key) ?? [];
    arr.push({ ...actor, copyNumber });
    map.set(key, arr);
  }

  const clusters: EnemyCluster[] = [];
  for (const [key, list] of map) {
    list.sort((a, b) => {
      if (a.copyNumber !== null && b.copyNumber !== null) return a.copyNumber - b.copyNumber;
      if (a.copyNumber !== null) return -1;
      if (b.copyNumber !== null) return 1;
      return a.name.localeCompare(b.name, 'ru');
    });
    const baseName = parseEnemyCopy(list[0]!.name).baseName;
    const maxLevel = Math.max(...list.map((a) => a.level));
    clusters.push({
      key,
      baseName,
      actors: list,
      count: list.length,
      maxLevel,
      isBossCandidate: list.length === 1,
    });
  }

  // Сначала более многочисленные группы, затем боссы — удобно для UI.
  return clusters.sort((a, b) => b.count - a.count || b.maxLevel - a.maxLevel || a.baseName.localeCompare(b.baseName, 'ru'));
}

/** Сопоставляет номера наклеек группы с номерами копий выбранного типа врагов. */
export function assignGroupToCluster(
  tokens: readonly DetectedToken[],
  cluster: EnemyCluster | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cluster) {
    for (const t of tokens) out[`token:${t.id}`] = '';
    return out;
  }

  const sortedTokens = tokens.slice().sort((a, b) => (a.token.number ?? 999) - (b.token.number ?? 999) || a.id - b.id);
  const usedActors = new Set<string>();
  const remainingTokens: DetectedToken[] = [];

  // Шаг 1: точное совпадение номера наклейки и номера копии существа («Череп 2» → «Гоблин 2»)
  for (const tok of sortedTokens) {
    const num = tok.token.number;
    const match = num !== null ? cluster.actors.find((a) => !usedActors.has(a.id) && a.copyNumber === num) : undefined;
    if (match) {
      out[`token:${tok.id}`] = match.id;
      usedActors.add(match.id);
    } else {
      remainingTokens.push(tok);
    }
  }

  // Шаг 2: оставшиеся жетоны распределяются по порядку оставшимся копиям
  const remainingActors = cluster.actors.filter((a) => !usedActors.has(a.id));
  for (let i = 0; i < remainingTokens.length; i++) {
    out[`token:${remainingTokens[i]!.id}`] = remainingActors[i]?.id ?? '';
  }

  return out;
}

/** Строит умную автоподстановку привязок по текущему кадру, встрече и настройкам Ведущего. */
export function suggestCameraBindings(input: {
  analysis: FrameAnalysisResult | null;
  actors: readonly BindableActor[];
  encounterActorIds: readonly string[];
  savedHeroBindings: Readonly<Record<string, string>>;
  prefs?: Partial<BindingPrefs>;
}): SuggestedBindingsResult {
  const prefs: BindingPrefs = {
    groupPriority: input.prefs?.groupPriority?.length ? input.prefs.groupPriority : [...DEFAULT_GROUP_PRIORITY],
    crownToBoss: input.prefs?.crownToBoss ?? true,
  };
  const actorIds = new Set(input.actors.map((a) => a.id));
  const heroes = input.actors.filter((a) => a.type === 'character' || a.alliance === 'party');
  const enemyClusters = clusterEnemies(input.actors, input.encounterActorIds);

  const tokens = input.analysis?.tokens ?? [];
  const heroPads = input.analysis?.heroPads ?? [];
  const classTokens = tokens.filter((t) => t.token.group === 'class');
  const nonClassTokens = tokens.filter((t) => t.token.group !== 'class');

  // Группируем вражеские жетоны по типу рисунка
  const byGroup = new Map<string, DetectedToken[]>();
  for (const t of nonClassTokens) {
    const arr = byGroup.get(t.token.group) ?? [];
    arr.push(t);
    byGroup.set(t.token.group, arr);
  }
  const priorityIndex = (g: string): number => {
    if (g === 'crown') return 999;
    const idx = prefs.groupPriority.indexOf(g);
    return idx >= 0 ? idx : 500;
  };
  const enemyGroups: DetectedTokenGroup[] = [...byGroup.entries()]
    .sort((a, b) => priorityIndex(a[0]) - priorityIndex(b[0]) || b[1].length - a[1].length)
    .map(([group, list]) => ({
      group,
      label: tokenGroupTitle(group),
      tokens: list.slice().sort((a, b) => (a.token.number ?? 999) - (b.token.number ?? 999) || a.id - b.id),
    }));

  const groupAssignments: Record<string, string> = {};
  const bindings: Record<string, string> = {};
  const usedClusters = new Set<string>();

  // 1. Корона босса → одиночный враг наивысшего уровня (если нет одиночных — просто самый сильный).
  const crownGroup = enemyGroups.find((g) => g.group === 'crown');
  if (crownGroup && prefs.crownToBoss && enemyClusters.length > 0) {
    const singles = enemyClusters.filter((c) => c.isBossCandidate && !usedClusters.has(c.key)).sort((a, b) => b.maxLevel - a.maxLevel);
    const boss = singles[0] ?? enemyClusters.filter((c) => !usedClusters.has(c.key)).sort((a, b) => b.maxLevel - a.maxLevel)[0];
    if (boss) {
      groupAssignments[crownGroup.group] = boss.key;
      usedClusters.add(boss.key);
      Object.assign(bindings, assignGroupToCluster(crownGroup.tokens, boss));
    }
  }

  // 2. Остальные группы врагов по приоритету; внутри одного приоритета выбираем кластер ближе по численности
  const normalGroups = enemyGroups.filter((g) => !(g.group === 'crown' && groupAssignments['crown']));
  const freeClusters = (): EnemyCluster[] => enemyClusters.filter((c) => !usedClusters.has(c.key));
  for (const grp of normalGroups) {
    const avail = freeClusters();
    if (avail.length === 0) {
      groupAssignments[grp.group] = '';
      for (const t of grp.tokens) bindings[`token:${t.id}`] = '';
      continue;
    }
    let chosen: EnemyCluster;
    if (normalGroups.length === 2 && avail.length === 2) {
      // Если 2 группы и 2 типа врагов — строго по порядку приоритета пользователя.
      chosen = avail[0]!;
    } else {
      // Сначала избегаем назначать одиночного босса большой толпе черепов, затем — ближайший размер.
      const multi = avail.filter((c) => c.count > 1);
      const candidates = grp.tokens.length > 1 && multi.length > 0 ? multi : avail;
      candidates.sort((a, b) => Math.abs(a.count - grp.tokens.length) - Math.abs(b.count - grp.tokens.length) || b.count - a.count);
      chosen = candidates[0]!;
    }
    groupAssignments[grp.group] = chosen.key;
    usedClusters.add(chosen.key);
    Object.assign(bindings, assignGroupToCluster(grp.tokens, chosen));
  }

  // 3. Постоянные жетоны классов героев (сначала сохранённые, потом по совпадению названия класса в описании героя)
  const usedHeroes = new Set<string>();
  for (const tok of classTokens) {
    const key = `token:${tok.id}`;
    const saved = input.savedHeroBindings[key];
    if (saved && actorIds.has(saved)) {
      bindings[key] = saved;
      usedHeroes.add(saved);
      continue;
    }
    const needle = tok.token.label.toLowerCase();
    const guess = heroes.find((h) => !usedHeroes.has(h.id) && h.line.toLowerCase().includes(needle));
    bindings[key] = guess?.id ?? '';
    if (guess) usedHeroes.add(guess.id);
  }

  // 4. Постоянные цветные подложки миниатюр героев
  for (const pad of heroPads) {
    const key = `pad:${pad.key}`;
    const saved = input.savedHeroBindings[key];
    bindings[key] = saved && actorIds.has(saved) ? saved : '';
  }

  return { enemyGroups, groupAssignments, classTokens, heroPads, bindings, enemyClusters };
}

/** Превращает словарь привязок `sourceKey → actorId` в плоский список для `CameraTracker`. */
export function bindingsMapToList(map: Readonly<Record<string, string>>): CameraBinding[] {
  const list: CameraBinding[] = [];
  for (const [sourceKey, actorId] of Object.entries(map)) {
    if (actorId) list.push({ sourceKey, actorId });
  }
  return list;
}
