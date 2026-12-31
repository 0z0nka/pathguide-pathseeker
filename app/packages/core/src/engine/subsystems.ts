/**
 * Подсистемы PF2e GM Core Remaster:
 * 1. Очки победы (Victory Points)
 * 2. Погоня (Chase)
 * 3. Влияние (Influence)
 * 4. Исследование (Research)
 * 5. Проникновение (Infiltration)
 * 6. Репутация (Reputation)
 *
 * Чистая модель данных, официальные расчёты PF2e (степени успеха, перенос крита в погоне,
 * исчерпание источников исследования, пороги насторожённости и очки преимущества в проникновении,
 * 7 ступеней репутации) и безспойлерная проекция для телефона игрока.
 */
import type { Outcome } from './rolls.ts';
import { levelDc } from './view.ts';

export type SubsystemKind = 'victory' | 'chase' | 'influence' | 'research' | 'infiltration' | 'reputation';

export const SUBSYSTEM_KIND_LABELS: Record<SubsystemKind, string> = {
  victory: 'Очки победы',
  chase: 'Погоня',
  influence: 'Влияние',
  research: 'Исследование',
  infiltration: 'Проникновение',
  reputation: 'Репутация',
};

/** Проверка навыка в подсистеме. КС никогда не отправляется на телефон игрока. */
export interface SubsystemCheckSpec {
  id: string;
  label: string;
  skillSlug: string;
  dc: number;
  secret?: boolean;
  revealed?: boolean;
  note?: string;
}

// --- 1. Очки победы (Victory Points) ---

export interface VictoryCounter {
  id: string;
  name: string;
  points: number;
  target: number | null;
}

export interface VictoryThreshold {
  id: string;
  points: number;
  label: string;
  effect: string;
  revealed: boolean;
}

export interface VictorySubsystemData {
  premise: string;
  timeUnit: 'rounds' | 'minutes' | 'hours' | 'days' | 'free';
  round: number;
  maxRounds: number | null;
  counters: VictoryCounter[];
  checks: SubsystemCheckSpec[];
  thresholds: VictoryThreshold[];
}

// --- 2. Погоня (Chase) ---

export interface ChaseObstacle {
  id: string;
  name: string;
  description: string;
  requiredPoints: number;
  currentPoints: number;
  overcome: boolean;
  revealed: boolean;
  checks: SubsystemCheckSpec[];
}

export interface ChaseParticipant {
  id: string;
  name: string;
  side: 'party' | 'pursuer';
  actorId?: string | null;
  obstacleIndex: number;
  pointsOnCurrent: number;
  actedThisRound: boolean;
}

export interface ChaseSubsystemData {
  mode: 'group' | 'individual';
  round: number;
  maxRounds: number | null;
  carryOverCrit: boolean;
  obstacles: ChaseObstacle[];
  participants: ChaseParticipant[];
}

// --- 3. Влияние (Influence) ---

export interface InfluenceModifierEntry {
  id: string;
  text: string;
  dcMod: number;
  revealed: boolean;
  active?: boolean;
}

export interface InfluenceThreshold {
  id: string;
  points: number;
  label: string;
  reward: string;
  revealed: boolean;
}

export interface InfluenceNpc {
  id: string;
  name: string;
  role: string;
  actorId?: string | null;
  revealed: boolean;
  points: number;
  perceptionDc: number;
  willDc: number;
  discoverySkills: SubsystemCheckSpec[];
  influenceSkills: SubsystemCheckSpec[];
  weaknesses: InfluenceModifierEntry[];
  resistances: InfluenceModifierEntry[];
  penalties: { id: string; text: string; revealed: boolean }[];
  thresholds: InfluenceThreshold[];
}

export interface InfluenceSubsystemData {
  round: number;
  maxRounds: number | null;
  roundDuration: string;
  actedActorIds: string[];
  npcs: InfluenceNpc[];
}

// --- 4. Исследование (Research) ---

export interface ResearchSource {
  id: string;
  name: string;
  description: string;
  maxPoints: number;
  earnedPoints: number;
  revealed: boolean;
  checks: SubsystemCheckSpec[];
}

export interface ResearchThreshold {
  id: string;
  points: number;
  label: string;
  discovery: string;
  revealed: boolean;
}

export interface ResearchSubsystemData {
  timeUnit: 'hours' | 'days' | 'weeks';
  elapsed: number;
  limit: number | null;
  points: number;
  sources: ResearchSource[];
  thresholds: ResearchThreshold[];
}

// --- 5. Проникновение (Infiltration) ---

export interface InfiltrationObjective {
  id: string;
  name: string;
  description: string;
  requiredPoints: number;
  currentPoints: number;
  completed: boolean;
  revealed: boolean;
  checks: SubsystemCheckSpec[];
}

export interface InfiltrationAwarenessThreshold {
  id: string;
  points: number;
  label: string;
  effect: string;
  dcMod: number;
  revealed: boolean;
}

export interface InfiltrationSubsystemData {
  objectiveMode: 'group' | 'individual';
  infiltrationPoints: number;
  awarenessPoints: number;
  edgePoints: number;
  hideAwarenessFromPlayers: boolean;
  autoAwarenessDcMod: boolean;
  objectives: InfiltrationObjective[];
  awarenessThresholds: InfiltrationAwarenessThreshold[];
  complications: { id: string; name: string; trigger: string; note: string; resolved: boolean }[];
  opportunities: { id: string; name: string; note: string; used: boolean }[];
}

// --- 6. Репутация (Reputation) ---

export interface ReputationLogEntry {
  id: string;
  at: number;
  delta: number;
  reason: string;
}

export interface ReputationFaction {
  id: string;
  name: string;
  description: string;
  points: number;
  revealed: boolean;
  perks: string;
  notes: string;
  log: ReputationLogEntry[];
}

export interface ReputationSubsystemData {
  showNumbersToPlayers: boolean;
  factions: ReputationFaction[];
}

export interface SubsystemScene {
  id: string;
  kind: SubsystemKind;
  name: string;
  shown: boolean;
  completed: boolean;
  /** Двигать ли реальные часы кампании при шаге времени подсистемы (по умолчанию true). */
  advanceClock?: boolean;
  /** Скрывать ли КС проверок подсистемы от телефонов игроков (по умолчанию false). */
  hideDcFromPlayers?: boolean;
  createdAt: number;
  updatedAt: number;
  notes: string;
  victory?: VictorySubsystemData;
  chase?: ChaseSubsystemData;
  influence?: InfluenceSubsystemData;
  research?: ResearchSubsystemData;
  infiltration?: InfiltrationSubsystemData;
  reputation?: ReputationSubsystemData;
}

// --- Безспойлерное представление для телефона игрока ---

export interface PhoneSubsystem {
  id: string;
  kind: SubsystemKind;
  kindLabel: string;
  name: string;
  completed: boolean;
  /** Если true — КС проверок скрыт от игроков; если false — КС показывается. */
  hideDcFromPlayers?: boolean;
  victory?: {
    premise: string;
    timeUnit: VictorySubsystemData['timeUnit'];
    round: number;
    maxRounds: number | null;
    counters: { id: string; name: string; points: number; target: number | null }[];
    revealedThresholds: { id: string; points: number; label: string; effect: string; reached: boolean }[];
  };
  chase?: {
    mode: 'group' | 'individual';
    round: number;
    maxRounds: number | null;
    totalObstacles: number;
    obstacles: {
      id: string;
      index: number;
      name: string;
      description: string;
      requiredPoints: number;
      currentPoints: number;
      overcome: boolean;
      knownSkills: string[];
    }[];
    participants: {
      id: string;
      name: string;
      side: 'party' | 'pursuer';
      obstacleIndex: number;
      pointsOnCurrent: number;
      actedThisRound: boolean;
    }[];
  };
  influence?: {
    round: number;
    maxRounds: number | null;
    roundDuration: string;
    npcs: {
      id: string;
      name: string;
      role: string;
      points: number;
      knownSkills: string[];
      weaknesses: string[];
      resistances: string[];
      penalties: string[];
      thresholds: { id: string; points: number; label: string; reward: string; reached: boolean }[];
    }[];
  };
  research?: {
    timeUnit: ResearchSubsystemData['timeUnit'];
    elapsed: number;
    limit: number | null;
    points: number;
    sources: {
      id: string;
      name: string;
      description: string;
      earnedPoints: number;
      maxPoints: number;
      exhausted: boolean;
      knownSkills: string[];
    }[];
    thresholds: { id: string; points: number; label: string; discovery: string; reached: boolean }[];
  };
  infiltration?: {
    objectiveMode: 'group' | 'individual';
    infiltrationPoints: number;
    awarenessPoints: number | null;
    awarenessThresholds: { id: string; points: number; label: string; effect: string; reached: boolean }[];
    edgePoints: number;
    objectives: {
      id: string;
      name: string;
      description: string;
      requiredPoints: number;
      currentPoints: number;
      completed: boolean;
      knownSkills: string[];
    }[];
  };
  reputation?: {
    showNumbers: boolean;
    factions: {
      id: string;
      name: string;
      description: string;
      tier: string;
      tierId: string;
      points: number | null;
      perks: string;
      recent: { delta: number; reason: string }[];
    }[];
  };
}

// --- Официальные правила PF2e GM Core Remaster ---

/** Стандартная шкала очков подсистем PF2e: крит. успех +2, успех +1, провал 0, крит. провал −1. */
export function subsystemOutcomePoints(outcome: Outcome): number {
  switch (outcome) {
    case 'criticalSuccess':
      return 2;
    case 'success':
      return 1;
    case 'failure':
      return 0;
    case 'criticalFailure':
      return -1;
  }
}

/** Прирост Насторожённости при провале в Проникновении: провал +1, крит. провал +2. */
export function infiltrationAwarenessDelta(outcome: Outcome): number {
  if (outcome === 'criticalFailure') return 2;
  if (outcome === 'failure') return 1;
  return 0;
}

/** Улучшить степень успеха на 1 шаг (например, за Очко преимущества в Проникновении). */
export function upgradeOutcomeOneStep(outcome: Outcome): Outcome {
  if (outcome === 'criticalFailure') return 'failure';
  if (outcome === 'failure') return 'success';
  return 'criticalSuccess';
}

/** КС по уровню группы с официальным модификатором сложности PF2e (лёгкий −2 / стандарт / сложный +2 / оч. сложный +5). */
export function subsystemLevelDc(partyLevel: number, difficulty: 'easy' | 'standard' | 'hard' | 'very-hard' = 'standard'): number {
  const base = levelDc(Math.max(0, Math.min(25, Math.trunc(partyLevel))));
  if (difficulty === 'easy') return base - 2;
  if (difficulty === 'hard') return base + 2;
  if (difficulty === 'very-hard') return base + 5;
  return base;
}

/** Официальные 7 ступеней Репутации PF2e GM Core (−50..+50). */
export interface ReputationTier {
  id: 'hated' | 'hostile' | 'unfriendly' | 'indifferent' | 'liked' | 'admired' | 'revered';
  label: string;
  min: number;
  max: number;
}

export const REPUTATION_TIERS: readonly ReputationTier[] = [
  { id: 'hated', label: 'Ненавидима', min: -50, max: -30 },
  { id: 'hostile', label: 'Враждебна', min: -29, max: -15 },
  { id: 'unfriendly', label: 'Недружелюбна', min: -14, max: -5 },
  { id: 'indifferent', label: 'Безразлична', min: -4, max: 4 },
  { id: 'liked', label: 'Приветлива', min: 5, max: 14 },
  { id: 'admired', label: 'Уважаема', min: 15, max: 29 },
  { id: 'revered', label: 'Почитаема', min: 30, max: 50 },
];

export function clampReputation(points: number): number {
  return Math.max(-50, Math.min(50, Math.trunc(points)));
}

export function reputationTierOf(points: number): ReputationTier {
  const clamped = clampReputation(points);
  for (const tier of REPUTATION_TIERS) {
    if (clamped >= tier.min && clamped <= tier.max) return tier;
  }
  return REPUTATION_TIERS[3]!;
}

/** Текущая авто-поправка КС от Насторожённости в Проникновении (берётся максимальная достигнутая пороговая поправка). */
export function infiltrationCurrentDcMod(data: InfiltrationSubsystemData): number {
  if (!data.autoAwarenessDcMod) return 0;
  let mod = 0;
  for (const t of data.awarenessThresholds) {
    if (data.awarenessPoints >= t.points && t.dcMod > mod) mod = t.dcMod;
  }
  return mod;
}

/**
 * Применяет очки к препятствию в Погоне (групповой или индивидуальный режим) с опциональным переносом излишка
 * при критическом успехе на следующее препятствие.
 */
export function applyChaseProgress(
  chase: ChaseSubsystemData,
  obstacleIndex: number,
  delta: number,
  participantId?: string | null,
): { overcomeNames: string[]; advancedToIndex: number | null } {
  const overcomeNames: string[] = [];
  if (!chase.obstacles.length) return { overcomeNames, advancedToIndex: null };
  const idx = Math.max(0, Math.min(chase.obstacles.length - 1, obstacleIndex));

  if (chase.mode === 'individual' && participantId) {
    const p = chase.participants.find((item) => item.id === participantId);
    if (!p) return { overcomeNames, advancedToIndex: null };
    let curIdx = Math.max(0, Math.min(chase.obstacles.length - 1, p.obstacleIndex));
    let remaining = delta;
    if (remaining < 0) {
      p.pointsOnCurrent = Math.max(0, p.pointsOnCurrent + remaining);
      return { overcomeNames, advancedToIndex: curIdx };
    }
    while (remaining > 0 && curIdx < chase.obstacles.length) {
      const obs = chase.obstacles[curIdx]!;
      const req = Math.max(1, obs.requiredPoints);
      const next = p.pointsOnCurrent + remaining;
      if (next >= req) {
        const overflow = next - req;
        overcomeNames.push(obs.name);
        if (curIdx + 1 < chase.obstacles.length) {
          curIdx += 1;
          p.obstacleIndex = curIdx;
          p.pointsOnCurrent = 0;
          chase.obstacles[curIdx]!.revealed = true;
          remaining = chase.carryOverCrit && delta >= 2 ? overflow : 0;
        } else {
          p.pointsOnCurrent = req;
          remaining = 0;
        }
      } else {
        p.pointsOnCurrent = next;
        remaining = 0;
      }
    }
    p.actedThisRound = true;
    return { overcomeNames, advancedToIndex: p.obstacleIndex };
  }

  // Групповой режим: очки копятся на самих препятствиях, все участники стороны «party» двигаются вместе.
  let curIdx = idx;
  let remaining = delta;
  if (remaining < 0) {
    const obs = chase.obstacles[curIdx]!;
    obs.currentPoints = Math.max(0, obs.currentPoints + remaining);
    obs.overcome = obs.currentPoints >= Math.max(1, obs.requiredPoints);
    return { overcomeNames, advancedToIndex: curIdx };
  }
  while (remaining > 0 && curIdx < chase.obstacles.length) {
    const obs = chase.obstacles[curIdx]!;
    const req = Math.max(1, obs.requiredPoints);
    const next = obs.currentPoints + remaining;
    if (next >= req) {
      const overflow = next - req;
      obs.currentPoints = req;
      obs.overcome = true;
      overcomeNames.push(obs.name);
      if (curIdx + 1 < chase.obstacles.length) {
        curIdx += 1;
        chase.obstacles[curIdx]!.revealed = true;
        for (const p of chase.participants) {
          if (p.side === 'party' && p.obstacleIndex < curIdx) p.obstacleIndex = curIdx;
        }
        remaining = chase.carryOverCrit && delta >= 2 ? overflow : 0;
      } else {
        remaining = 0;
      }
    } else {
      obs.currentPoints = next;
      remaining = 0;
    }
  }
  if (participantId) {
    const p = chase.participants.find((item) => item.id === participantId);
    if (p) p.actedThisRound = true;
  }
  return { overcomeNames, advancedToIndex: curIdx };
}

/** Применяет очки к источнику в Исследовании с учётом лимита источника (исчерпанный источник не даёт больше очков). */
export function applyResearchProgress(
  research: ResearchSubsystemData,
  sourceId: string,
  delta: number,
): { applied: number; exhausted: boolean } {
  const source = research.sources.find((s) => s.id === sourceId);
  if (!source) {
    research.points = Math.max(0, research.points + delta);
    return { applied: delta, exhausted: false };
  }
  const max = Math.max(0, source.maxPoints);
  if (delta >= 0) {
    const room = Math.max(0, max - source.earnedPoints);
    const applied = Math.min(room, delta);
    source.earnedPoints += applied;
    research.points = Math.max(0, research.points + applied);
    return { applied, exhausted: source.earnedPoints >= max };
  }
  // Отрицательный результат (критический провал −1 ОИ) уменьшает общие очки исследования, но не «размораживает» лимит сверх 0.
  const prevPoints = research.points;
  research.points = Math.max(0, research.points + delta);
  const applied = research.points - prevPoints;
  return { applied, exhausted: source.earnedPoints >= max };
}

/** Создаёт новую заготовку подсистемы с разумными значениями по умолчанию и КС под уровень группы. */
export function createDefaultSubsystem(
  kind: SubsystemKind,
  name: string,
  partyLevel: number,
  makeId: () => string = () => Math.random().toString(36).slice(2, 12),
): SubsystemScene {
  const now = Date.now();
  const dcStd = subsystemLevelDc(partyLevel, 'standard');
  const dcEasy = subsystemLevelDc(partyLevel, 'easy');
  const dcHard = subsystemLevelDc(partyLevel, 'hard');
  const base: SubsystemScene = {
    id: makeId(),
    kind,
    name: name.trim() || SUBSYSTEM_KIND_LABELS[kind],
    shown: false,
    completed: false,
    createdAt: now,
    updatedAt: now,
    notes: '',
  };
  switch (kind) {
    case 'victory':
      base.victory = {
        premise: '',
        timeUnit: 'rounds',
        round: 1,
        maxRounds: null,
        counters: [{ id: makeId(), name: 'Очки победы', points: 0, target: 10 }],
        checks: [{ id: makeId(), label: 'Основная проверка', skillSlug: 'diplomacy', dc: dcStd, revealed: true }],
        thresholds: [
          { id: makeId(), points: 5, label: 'Частичный успех', effect: '', revealed: false },
          { id: makeId(), points: 10, label: 'Полный успех', effect: '', revealed: false },
        ],
      };
      break;
    case 'chase':
      base.chase = {
        mode: 'group',
        round: 1,
        maxRounds: null,
        carryOverCrit: true,
        obstacles: [
          {
            id: makeId(),
            name: 'Препятствие 1',
            description: '',
            requiredPoints: 4,
            currentPoints: 0,
            overcome: false,
            revealed: true,
            checks: [
              { id: makeId(), label: 'Атлетика', skillSlug: 'athletics', dc: dcStd, revealed: true },
              { id: makeId(), label: 'Акробатика', skillSlug: 'acrobatics', dc: dcStd, revealed: true },
            ],
          },
          {
            id: makeId(),
            name: 'Препятствие 2',
            description: '',
            requiredPoints: 4,
            currentPoints: 0,
            overcome: false,
            revealed: false,
            checks: [{ id: makeId(), label: 'Восприятие', skillSlug: 'perception', dc: dcHard, revealed: true }],
          },
          {
            id: makeId(),
            name: 'Препятствие 3',
            description: '',
            requiredPoints: 4,
            currentPoints: 0,
            overcome: false,
            revealed: false,
            checks: [{ id: makeId(), label: 'Скрытность', skillSlug: 'stealth', dc: dcStd, revealed: true }],
          },
        ],
        participants: [],
      };
      break;
    case 'influence':
      base.influence = {
        round: 1,
        maxRounds: 3,
        roundDuration: '15 мин',
        actedActorIds: [],
        npcs: [
          {
            id: makeId(),
            name: 'Важный собеседник',
            role: '',
            actorId: null,
            revealed: true,
            points: 0,
            perceptionDc: dcStd,
            willDc: dcStd,
            discoverySkills: [
              { id: makeId(), label: 'Восприятие', skillSlug: 'perception', dc: dcStd, secret: true, revealed: false },
              { id: makeId(), label: 'Общество', skillSlug: 'society', dc: dcEasy, secret: true, revealed: false },
            ],
            influenceSkills: [
              { id: makeId(), label: 'Дипломатия', skillSlug: 'diplomacy', dc: dcStd, revealed: true },
              { id: makeId(), label: 'Обман', skillSlug: 'deception', dc: dcHard, revealed: false },
            ],
            weaknesses: [],
            resistances: [],
            penalties: [],
            thresholds: [
              { id: makeId(), points: 2, label: 'Порог 2', reward: '', revealed: false },
              { id: makeId(), points: 4, label: 'Порог 4', reward: '', revealed: false },
            ],
          },
        ],
      };
      break;
    case 'research':
      base.research = {
        timeUnit: 'hours',
        elapsed: 0,
        limit: 8,
        points: 0,
        sources: [
          {
            id: makeId(),
            name: 'Архив / библиотека',
            description: '',
            maxPoints: 6,
            earnedPoints: 0,
            revealed: true,
            checks: [
              { id: makeId(), label: 'Общество', skillSlug: 'society', dc: dcStd, revealed: true },
              { id: makeId(), label: 'Аркана', skillSlug: 'arcana', dc: dcStd, revealed: true },
            ],
          },
        ],
        thresholds: [
          { id: makeId(), points: 3, label: 'Первая зацепка', discovery: '', revealed: false },
          { id: makeId(), points: 6, label: 'Ключевое открытие', discovery: '', revealed: false },
        ],
      };
      break;
    case 'infiltration':
      base.infiltration = {
        objectiveMode: 'group',
        infiltrationPoints: 0,
        awarenessPoints: 0,
        edgePoints: 1,
        hideAwarenessFromPlayers: false,
        autoAwarenessDcMod: true,
        objectives: [
          {
            id: makeId(),
            name: 'Проникнуть внутрь',
            description: '',
            requiredPoints: 4,
            currentPoints: 0,
            completed: false,
            revealed: true,
            checks: [
              { id: makeId(), label: 'Скрытность', skillSlug: 'stealth', dc: dcStd, revealed: true },
              { id: makeId(), label: 'Воровство', skillSlug: 'thievery', dc: dcStd, revealed: true },
            ],
          },
        ],
        awarenessThresholds: [
          { id: makeId(), points: 5, label: 'Подозрения (5)', effect: 'Охрана настороже: +1 к КС проверок', dcMod: 1, revealed: false },
          { id: makeId(), points: 10, label: 'Поиски (10)', effect: 'Усилены патрули: +2 к КС проверок', dcMod: 2, revealed: false },
          { id: makeId(), points: 15, label: 'Тревога (15)', effect: 'Начинается активный поиск: +3 к КС', dcMod: 3, revealed: false },
          { id: makeId(), points: 20, label: 'Раскрытие (20)', effect: 'Проникновение провалено', dcMod: 5, revealed: false },
        ],
        complications: [],
        opportunities: [],
      };
      break;
    case 'reputation':
      base.reputation = {
        showNumbersToPlayers: true,
        factions: [
          {
            id: makeId(),
            name: 'Новая фракция',
            description: '',
            points: 0,
            revealed: true,
            perks: '',
            notes: '',
            log: [],
          },
        ],
      };
      break;
  }
  return base;
}

/**
 * Строгая безспойлерная проекция сцены для телефона игрока:
 * - Неотмеченные `shown: false` не передаются вовсе.
 * - НИКАКИЕ КС, заметки Ведущего, скрытые препятствия/NPC/источники/фракции/пороги/осложнения не попадают в объект.
 */
export function toPhoneSubsystem(scene: SubsystemScene): PhoneSubsystem | null {
  if (!scene.shown) return null;
  const base: PhoneSubsystem = {
    id: scene.id,
    kind: scene.kind,
    kindLabel: SUBSYSTEM_KIND_LABELS[scene.kind],
    name: scene.name,
    completed: scene.completed,
    hideDcFromPlayers: Boolean(scene.hideDcFromPlayers),
  };
  switch (scene.kind) {
    case 'victory': {
      const v = scene.victory;
      if (!v) return base;
      const primaryPoints = v.counters[0]?.points ?? 0;
      base.victory = {
        premise: v.premise,
        timeUnit: v.timeUnit,
        round: v.round,
        maxRounds: v.maxRounds,
        counters: v.counters.map((c) => ({ id: c.id, name: c.name, points: c.points, target: c.target })),
        revealedThresholds: v.thresholds
          .filter((t) => t.revealed)
          .map((t) => ({ id: t.id, points: t.points, label: t.label, effect: t.effect, reached: primaryPoints >= t.points })),
      };
      break;
    }
    case 'chase': {
      const c = scene.chase;
      if (!c) return base;
      const maxPartyIdx = c.participants
        .filter((p) => p.side === 'party')
        .reduce((max, p) => Math.max(max, p.obstacleIndex), -1);
      base.chase = {
        mode: c.mode,
        round: c.round,
        maxRounds: c.maxRounds,
        totalObstacles: c.obstacles.length,
        obstacles: c.obstacles
          .map((o, index) => ({ o, index }))
          .filter(({ o, index }) => o.revealed || o.overcome || index <= maxPartyIdx)
          .map(({ o, index }) => ({
            id: o.id,
            index,
            name: o.name,
            description: o.description,
            requiredPoints: o.requiredPoints,
            currentPoints: o.currentPoints,
            overcome: o.overcome,
            knownSkills: o.checks.filter((ch) => ch.revealed !== false).map((ch) => ch.label),
          })),
        participants: c.participants.map((p) => ({
          id: p.id,
          name: p.name,
          side: p.side,
          obstacleIndex: p.obstacleIndex,
          pointsOnCurrent: p.pointsOnCurrent,
          actedThisRound: p.actedThisRound,
        })),
      };
      break;
    }
    case 'influence': {
      const inf = scene.influence;
      if (!inf) return base;
      base.influence = {
        round: inf.round,
        maxRounds: inf.maxRounds,
        roundDuration: inf.roundDuration,
        npcs: inf.npcs
          .filter((n) => n.revealed)
          .map((n) => ({
            id: n.id,
            name: n.name,
            role: n.role,
            points: n.points,
            knownSkills: n.influenceSkills.filter((s) => s.revealed).map((s) => s.label),
            weaknesses: n.weaknesses.filter((w) => w.revealed).map((w) => w.text),
            resistances: n.resistances.filter((r) => r.revealed).map((r) => r.text),
            penalties: n.penalties.filter((p) => p.revealed).map((p) => p.text),
            thresholds: n.thresholds
              .filter((t) => t.revealed)
              .map((t) => ({ id: t.id, points: t.points, label: t.label, reward: t.reward, reached: n.points >= t.points })),
          })),
      };
      break;
    }
    case 'research': {
      const r = scene.research;
      if (!r) return base;
      base.research = {
        timeUnit: r.timeUnit,
        elapsed: r.elapsed,
        limit: r.limit,
        points: r.points,
        sources: r.sources
          .filter((s) => s.revealed)
          .map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            earnedPoints: s.earnedPoints,
            maxPoints: s.maxPoints,
            exhausted: s.earnedPoints >= s.maxPoints,
            knownSkills: s.checks.filter((ch) => ch.revealed !== false).map((ch) => ch.label),
          })),
        thresholds: r.thresholds
          .filter((t) => t.revealed)
          .map((t) => ({ id: t.id, points: t.points, label: t.label, discovery: t.discovery, reached: r.points >= t.points })),
      };
      break;
    }
    case 'infiltration': {
      const i = scene.infiltration;
      if (!i) return base;
      base.infiltration = {
        objectiveMode: i.objectiveMode,
        infiltrationPoints: i.infiltrationPoints,
        awarenessPoints: i.hideAwarenessFromPlayers ? null : i.awarenessPoints,
        awarenessThresholds: i.hideAwarenessFromPlayers
          ? []
          : i.awarenessThresholds
              .filter((t) => t.revealed)
              .map((t) => ({
                id: t.id,
                points: t.points,
                label: t.label,
                effect: t.effect,
                reached: i.awarenessPoints >= t.points,
              })),
        edgePoints: i.edgePoints,
        objectives: i.objectives
          .filter((o) => o.revealed || o.completed)
          .map((o) => ({
            id: o.id,
            name: o.name,
            description: o.description,
            requiredPoints: o.requiredPoints,
            currentPoints: o.currentPoints,
            completed: o.completed,
            knownSkills: o.checks.filter((ch) => ch.revealed !== false).map((ch) => ch.label),
          })),
      };
      break;
    }
    case 'reputation': {
      const rep = scene.reputation;
      if (!rep) return base;
      base.reputation = {
        showNumbers: rep.showNumbersToPlayers,
        factions: rep.factions
          .filter((f) => f.revealed)
          .map((f) => {
            const tier = reputationTierOf(f.points);
            return {
              id: f.id,
              name: f.name,
              description: f.description,
              tier: tier.label,
              tierId: tier.id,
              points: rep.showNumbersToPlayers ? f.points : null,
              perks: f.perks,
              recent: f.log.slice(-5).map((l) => ({ delta: l.delta, reason: l.reason })),
            };
          }),
      };
      break;
    }
  }
  return base;
}
