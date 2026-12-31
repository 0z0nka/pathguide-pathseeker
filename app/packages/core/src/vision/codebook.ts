import rawData from './codebook-data.json';

export type CornerKey = 'TL' | 'TR' | 'BR' | 'BL';
export type EnemyIconKey =
  | 'skull'
  | 'ghoul'
  | 'crown'
  | 'wolf'
  | 'spider'
  | 'blades'
  | 'staff'
  | 'horns'
  | 'shield'
  | 'star';
export type TokenGroup = EnemyIconKey | 'class';
export type RingSize = 2 | 3 | 4;
export type HeroPadKey = 'blue' | 'orange' | 'purple' | 'yellow' | 'cyan';

export interface EnemyIconPreset {
  key: EnemyIconKey;
  label: string;
  accent: string;
  numbered: boolean;
}

export const ENEMY_ICON_PRESETS: readonly EnemyIconPreset[] = [
  { key: 'skull', label: 'Череп', accent: '#9e2626', numbered: true },
  { key: 'ghoul', label: 'Гуль / вампир', accent: '#6b2956', numbered: true },
  { key: 'crown', label: 'Корона босса', accent: '#b8861e', numbered: false },
  { key: 'wolf', label: 'Волк / зверь', accent: '#7c4a21', numbered: true },
  { key: 'spider', label: 'Паук / насекомое', accent: '#334155', numbered: true },
  { key: 'blades', label: 'Клинки / бандит', accent: '#9a3412', numbered: true },
  { key: 'staff', label: 'Посох / культист', accent: '#4c1d95', numbered: true },
  { key: 'horns', label: 'Рога / демон', accent: '#881337', numbered: true },
  { key: 'shield', label: 'Щит / стражник', accent: '#1e40af', numbered: true },
  { key: 'star', label: 'Звезда / союзник', accent: '#15803d', numbered: true },
] as const;

export const ENEMY_PRESET_BY_KEY = new Map<EnemyIconKey, EnemyIconPreset>(
  ENEMY_ICON_PRESETS.map((p) => [p.key, p]),
);

export interface CornerDef {
  id: number;
  key: CornerKey;
  label: string;
  title: string;
  bits: number;
  /** Локальная координата вершины зелёного уголка-прицела в системе чёрного квадрата [0..1]×[0..1]. */
  aimerLocal: [number, number];
}

export interface SizeMarkerDef {
  size: RingSize;
  label: string;
  title: string;
  bits: number;
  outerDiameterMm: number;
}

export interface TokenDef {
  id: number;
  bits: number;
  group: TokenGroup;
  icon: string;
  number: number | null;
  label: string;
  short: string;
  accent: string;
  sheet: boolean;
}

export interface HeroPadDef {
  key: HeroPadKey;
  label: string;
  short: string;
  hex: string;
}

export interface VisionGeometryMm {
  cellMm: number;
  corner: {
    outerSize: number;
    markerSize: number;
    gridSize: number;
    aimerOffsetNorm: number;
    aimerStrokeMm: number;
    aimerLengthMm: number;
    aimerColor: string;
  };
  token: {
    diameter: number;
    outerWhiteR: number;
    outerBlackR: [number, number];
    codeBandR: [number, number];
    innerWhiteR: [number, number];
    artworkR: number;
    segments: number;
  };
  sizeRing: {
    holeDiameter: number;
    outerDiameters: Record<string, number>;
    innerWhiteR: [number, number];
    innerBlackR: [number, number];
    codeBandR: [number, number];
    outerBlackR: [number, number];
    outerWhiteR: [number, number];
    segments: number;
  };
  heroPad: {
    size: number;
    cornerRadius: number;
    baseCircleDiameter: number;
  };
}

export interface CodebookData {
  version: number;
  geometryMm: VisionGeometryMm;
  corners: CornerDef[];
  sizeMarkers: SizeMarkerDef[];
  tokens: TokenDef[];
  extendedRingBits: number[];
  heroPads: HeroPadDef[];
}

export const CODEBOOK: CodebookData = rawData as unknown as CodebookData;
export const GEOM_MM: VisionGeometryMm = CODEBOOK.geometryMm;

/** Количество защищённых кодов с исправлением 1 ошибки (от блика или тени). */
export const PROTECTED_RING_COUNT = CODEBOOK.tokens.length;
/** Дополнительные 16-битные коды (расширенный диапазон до 130 жетонов). */
export const EXTENDED_RING_BITS: readonly number[] = CODEBOOK.extendedRingBits ?? [];
/** Общий запас уникальных кольцевых кодов. */
export const TOTAL_RING_COUNT = PROTECTED_RING_COUNT + EXTENDED_RING_BITS.length;

/** 20 основных классов, входящих в стандартный лист печати. */
export const CORE_CLASS_TOKENS: readonly TokenDef[] = CODEBOOK.tokens.filter((t) => t.group === 'class' && t.sheet);
/** Все 30 классов Pathfinder 2e из словаря. */
export const ALL_CLASS_TOKENS: readonly TokenDef[] = CODEBOOK.tokens.filter((t) => t.group === 'class');
/** Враги по умолчанию: только Черепа 1–7 и Гули 1–7 (Корона босса включается вручную). */
export const DEFAULT_ENABLED_ENEMY_IDS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

export function defaultEnabledEnemyIds(): number[] {
  return [...DEFAULT_ENABLED_ENEMY_IDS];
}

export const CORNER_BY_KEY: Record<CornerKey, CornerDef> = {
  TL: CODEBOOK.corners.find((c) => c.key === 'TL')!,
  TR: CODEBOOK.corners.find((c) => c.key === 'TR')!,
  BR: CODEBOOK.corners.find((c) => c.key === 'BR')!,
  BL: CODEBOOK.corners.find((c) => c.key === 'BL')!,
};

export const TOKEN_BY_ID = new Map<number, TokenDef>(CODEBOOK.tokens.map((t) => [t.id, t]));
export const HERO_PAD_BY_KEY = new Map<HeroPadKey, HeroPadDef>(CODEBOOK.heroPads.map((p) => [p.key, p]));

export function popcount(n: number): number {
  let x = n >>> 0;
  let count = 0;
  while (x) {
    x &= x - 1;
    count++;
  }
  return count;
}

/** Поворот квадратной N×N битовой матрицы (row-major, bit r*N+c) на 90° по часовой стрелке (Y вниз). */
export function rotateMatrixCW(bits: number, n: number): number {
  let out = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if ((bits >>> (r * n + c)) & 1) {
        const nr = c;
        const nc = n - 1 - r;
        out |= 1 << (nr * n + nc);
      }
    }
  }
  return out >>> 0;
}

export function matrixRotations(bits: number, n: number): [number, number, number, number] {
  const r0 = bits >>> 0;
  const r1 = rotateMatrixCW(r0, n);
  const r2 = rotateMatrixCW(r1, n);
  const r3 = rotateMatrixCW(r2, n);
  return [r0, r1, r2, r3];
}

/** Циклический сдвиг 16-битного кольца: бит 0 -> бит (shift % 16). */
export function rotateRing16(bits: number, shift: number): number {
  const s = ((shift % 16) + 16) % 16;
  return (((bits >>> 0) >>> s) | ((bits >>> 0) << (16 - s))) & 0xffff;
}

const CORNER_ROTATIONS: { def: CornerDef; rot: number; bits: number }[] = [];
for (const def of CODEBOOK.corners) {
  const rots = matrixRotations(def.bits, 4);
  for (let rot = 0; rot < 4; rot++) {
    CORNER_ROTATIONS.push({ def, rot, bits: rots[rot]! });
  }
}

const SIZE_RING_LUT: { def: SizeMarkerDef; shift: number; bits: number }[] = [];
for (const def of CODEBOOK.sizeMarkers) {
  for (let shift = 0; shift < 16; shift++) {
    const rotated = (((def.bits << shift) | (def.bits >>> (16 - shift))) & 0xffff) >>> 0;
    SIZE_RING_LUT.push({ def, shift, bits: rotated });
  }
}

export interface CornerDecodeResult {
  corner: CornerDef;
  /** Сколько раз канонический маркер был повёрнут на 90° по часовой стрелке на фото. */
  rot: number;
  distance: number;
}

/**
 * Декодирует 16-битную внутренность углового ArUco 4×4 (бит=1 → белая ячейка, row-major Y вниз).
 * При дистанции 8 между кодами безопасно допускает до 2 ошибок.
 */
export function decodeCorner4x4(bits: number, maxDistance = 2): CornerDecodeResult | null {
  const val = bits & 0xffff;
  let best: CornerDecodeResult | null = null;
  let secondDist = 99;
  for (const entry of CORNER_ROTATIONS) {
    const d = popcount(val ^ entry.bits);
    if (!best || d < best.distance) {
      secondDist = best ? best.distance : 99;
      best = { corner: entry.def, rot: entry.rot, distance: d };
    } else if (d < secondDist && entry.def.id !== best.corner.id) {
      secondDist = d;
    }
  }
  if (!best || best.distance > maxDistance) return null;
  if (secondDist - best.distance < 2) return null;
  return best;
}

export interface SizeRingDecodeResult {
  marker: SizeMarkerDef;
  shift: number;
  distance: number;
}

/**
 * Декодирует 16-сегментное кодовое кольцо кольцевой наклейки-«бублика» (бит=1 → ЧЁРНЫЙ сегмент).
 * При взаимной циклической дистанции 6 безопасно исправляет 1 ошибку при зазоре ≥ 3 до второго размера.
 */
export function decodeSizeRing16(bits: number, maxDistance = 1): SizeRingDecodeResult | null {
  const val = bits & 0xffff;
  let best: SizeRingDecodeResult | null = null;
  let secondDist = 99;
  for (const entry of SIZE_RING_LUT) {
    const d = popcount(val ^ entry.bits);
    if (!best || d < best.distance) {
      if (best && entry.def.size !== best.marker.size) {
        secondDist = Math.min(secondDist, best.distance);
      }
      best = { marker: entry.def, shift: entry.shift, distance: d };
    } else if (entry.def.size !== best.marker.size && d < secondDist) {
      secondDist = d;
    }
  }
  if (!best || best.distance > maxDistance) return null;
  if (best.distance === 0) return secondDist > 0 ? best : null;
  if (secondDist - best.distance < 3) return null;
  return best;
}

export interface RingDecodeResult {
  token: TokenDef;
  /** Сдвиг (0..15): на сколько сегментов по часовой стрелке повёрнут жетон относительно печати. */
  shift: number;
  distance: number;
}

export interface SoftRingDecodeResult extends RingDecodeResult {
  /** Непрерывная согласованность (корреляция) всех 16 сегментов в [-1..1]. */
  softScore: number;
  /** Запас отрыва от второго ближайшего другого жетона. */
  margin: number;
}

export interface SoftRingDecodeOptions {
  /** ID жетонов, которые уже привязаны в текущем бою (мягкий приоритет при пограничных бликах). */
  boundTokenIds?: ReadonlySet<number> | null;
  /** Средний насыщенный оттенок рисунка в центре жетона (используется только при явной цветной краске). */
  centerColorHue?: { h: number; s: number } | null;
}

type RingLutEntry = { token: TokenDef; shift: number; bits: number };

const RING_LUT: RingLutEntry[] = [];
for (const token of CODEBOOK.tokens) {
  for (let shift = 0; shift < 16; shift++) {
    // shift = сколько сегментов CW повернулся токен: бит i оригинала переходит в (i + shift) % 16
    const rotated = (((token.bits << shift) | (token.bits >>> (16 - shift))) & 0xffff) >>> 0;
    RING_LUT.push({ token, shift, bits: rotated });
  }
}

const extraLutCache = new WeakMap<readonly TokenDef[], Map<string, RingLutEntry[]>>();
const baseFilteredLutCache = new Map<string, RingLutEntry[]>();

function buildRingLut(
  extraTokens: readonly TokenDef[] | undefined,
  enabledClassIcons: readonly string[] | null | undefined,
  enabledEnemyIds: readonly number[] | null | undefined,
): RingLutEntry[] {
  const allowedClasses = enabledClassIcons != null ? new Set(enabledClassIcons) : null;
  const allowedEnemies = enabledEnemyIds != null ? new Set(enabledEnemyIds) : null;
  // Сначала объединяем стандартный словарь и пользовательские метки (id 35..44 перезаписывают доп. классы),
  // и только потом фильтруем по итоговому group и id.
  const merged = new Map<number, TokenDef>();
  for (const t of CODEBOOK.tokens) merged.set(t.id, t);
  if (extraTokens) {
    for (const t of extraTokens) merged.set(t.id, t);
  }
  const lut: RingLutEntry[] = [];
  for (const token of merged.values()) {
    if (token.group === 'class') {
      if (allowedClasses && !allowedClasses.has(token.icon)) continue;
    } else {
      if (allowedEnemies && !allowedEnemies.has(token.id)) continue;
    }
    for (let shift = 0; shift < 16; shift++) {
      const rotated = (((token.bits << shift) | (token.bits >>> (16 - shift))) & 0xffff) >>> 0;
      lut.push({ token, shift, bits: rotated });
    }
  }
  return lut;
}

function getRingLut(
  extraTokens?: readonly TokenDef[],
  enabledClassIcons?: readonly string[] | null,
  enabledEnemyIds?: readonly number[] | null,
): RingLutEntry[] {
  const useExtra = Boolean(extraTokens && extraTokens.length > 0);
  const classKey = enabledClassIcons == null ? '*' : [...new Set(enabledClassIcons)].sort().join(',');
  const enemyKey = enabledEnemyIds == null ? '*' : [...new Set(enabledEnemyIds)].sort((a, b) => a - b).join(',');
  const key = `${classKey}|${enemyKey}`;
  if (!useExtra) {
    if (key === '*|*') return RING_LUT;
    const cached = baseFilteredLutCache.get(key);
    if (cached) return cached;
    const built = buildRingLut(undefined, enabledClassIcons, enabledEnemyIds);
    baseFilteredLutCache.set(key, built);
    return built;
  }
  let perExtra = extraLutCache.get(extraTokens!);
  if (!perExtra) {
    perExtra = new Map();
    extraLutCache.set(extraTokens!, perExtra);
  }
  const cached = perExtra.get(key);
  if (cached) return cached;
  const built = buildRingLut(extraTokens, enabledClassIcons, enabledEnemyIds);
  perExtra.set(key, built);
  return built;
}

/**
 * Декодирует 16-сегментное кольцо (бит=1 → ЧЁРНЫЙ сегмент, обход по часовой стрелке от +X при Y вниз).
 * При исправлении 1 ошибки (`distance > 0`) всегда требует зазор не менее 2 бит до второго ближайшего кода —
 * без риска перепутать два жетона или принять случайный рисунок за метку.
 * При переданном `enabledClassIcons` ищет только указанные классы.
 * При переданном `enabledEnemyIds` ищет только не-классовые метки с указанными id.
 */
export function decodeRing16(
  bits: number,
  maxDistance = 1,
  extraTokens?: readonly TokenDef[],
  enabledClassIcons?: readonly string[] | null,
  enabledEnemyIds?: readonly number[] | null,
): RingDecodeResult | null {
  const val = bits & 0xffff;
  const lut = getRingLut(extraTokens, enabledClassIcons, enabledEnemyIds);
  if (lut.length === 0) return null;
  let best: RingDecodeResult | null = null;
  let secondDist = 99;
  for (const entry of lut) {
    const d = popcount(val ^ entry.bits);
    if (!best || d < best.distance) {
      if (best && entry.token.id !== best.token.id) {
        secondDist = Math.min(secondDist, best.distance);
      }
      best = { token: entry.token, shift: entry.shift, distance: d };
    } else if (entry.token.id !== best.token.id && d < secondDist) {
      secondDist = d;
    }
  }
  if (!best || best.distance > maxDistance) return null;
  if (best.distance === 0) return secondDist > 0 ? best : null;
  if (secondDist - best.distance < 2) return null;
  return best;
}

function accentHueOf(hex: string): number | null {
  const [r, g, b] = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (max <= 0 || d / max < 0.22) return null;
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return h;
}

function hueAngleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Мягкое (непрерывное) декодирование 16-сегментного кольца:
 * - `segNorm[s]` — локально-нормированное значение сегмента в [-1.5, +1.5], где `+1` = чёрный, `-1` = белый;
 * - вместо одного глобального порога используется непрерывная корреляция с учётом относительного отрыва
 *   от второго лучшего кода, что резко снижает подмены при бликах лампы на одном краю жетона.
 */
export function decodeRing16Soft(
  segNorm: readonly number[],
  extraTokens?: readonly TokenDef[],
  enabledClassIcons?: readonly string[] | null,
  enabledEnemyIds?: readonly number[] | null,
  opts?: SoftRingDecodeOptions,
): SoftRingDecodeResult | null {
  if (segNorm.length !== 16) return null;
  const lut = getRingLut(extraTokens, enabledClassIcons, enabledEnemyIds);
  if (lut.length === 0) return null;

  let absSum = 0;
  let hardBits = 0;
  let ones = 0;
  for (let s = 0; s < 16; s++) {
    const v = segNorm[s]!;
    absSum += Math.abs(v);
    if (v > 0) {
      hardBits |= 1 << s;
      ones++;
    }
  }
  if (ones < 4 || ones > 12) return null;
  const denom = Math.max(0.25, absSum);

  const bound = opts?.boundTokenIds;
  const center = opts?.centerColorHue;
  const useColor = Boolean(center && center.s >= 0.25);

  // Кэшируем оттенок акцента и бонусы по token.id внутри вызова.
  const tokenBonusCache = new Map<number, number>();
  const bonusFor = (token: TokenDef): number => {
    const cached = tokenBonusCache.get(token.id);
    if (cached !== undefined) return cached;
    let bonus = 0;
    if (bound?.has(token.id)) bonus += 0.045;
    if (useColor && center) {
      const ah = accentHueOf(token.accent);
      if (ah !== null) {
        const diff = hueAngleDiff(center.h, ah);
        if (diff <= 35) bonus += 0.05;
        else if (center.s >= 0.35 && diff > 65) bonus -= 0.05;
      }
    }
    if (token.id >= PROTECTED_RING_COUNT) bonus -= 0.06;
    tokenBonusCache.set(token.id, bonus);
    return bonus;
  };

  let bestTokenId = -1;
  let bestScore = -999;
  let bestSoft = -999;
  let bestShift = 0;
  let bestHamming = 16;
  let bestToken: TokenDef | null = null;
  let secondScore = -999;

  for (let i = 0; i < lut.length; i++) {
    const entry = lut[i]!;
    const bits = entry.bits;
    let dot = 0;
    for (let s = 0; s < 16; s++) {
      dot += ((bits >>> s) & 1 ? 1 : -1) * segNorm[s]!;
    }
    const softScore = dot / denom;
    const score = softScore + bonusFor(entry.token);
    if (score > bestScore) {
      if (bestTokenId !== -1 && entry.token.id !== bestTokenId) {
        if (bestScore > secondScore) secondScore = bestScore;
      }
      bestTokenId = entry.token.id;
      bestToken = entry.token;
      bestScore = score;
      bestSoft = softScore;
      bestShift = entry.shift;
      bestHamming = popcount(hardBits ^ bits);
    } else if (entry.token.id !== bestTokenId && score > secondScore) {
      secondScore = score;
    }
  }

  if (!bestToken) return null;
  const margin = secondScore > -900 ? bestScore - secondScore : 1;
  if (bestHamming > 1) return null;
  if (bestHamming === 0) {
    if (bestSoft < 0.4 || margin < 0.08) return null;
  } else {
    if (bestSoft < 0.48 || margin < 0.14) return null;
  }
  return {
    token: bestToken,
    shift: bestShift,
    distance: bestHamming,
    softScore: bestSoft,
    margin,
  };
}

// --- Конструктор набора наклеек-меток и распределение постоянных кодов ----------------------------

/** Группа врагов или нейтралов в конструкторе печатного листа. */
export interface MarkerGroupSpec {
  id: string;
  icon: EnemyIconKey;
  label: string;
  count: number;
  startNumber: number;
  numbered: boolean;
}

/** Количество обводок каждого размера (на каждую обводку печатается пара наклеек без запасных). */
export interface SizeMarkerRingsConfig {
  2: number;
  3: number;
  4: number;
}

/** Настройки печатного листа наклеек A4 (1:1). */
export interface MarkerSheetConfig {
  groups: MarkerGroupSpec[];
  classIcons: string[];
  diameterMm: number;
  /** Сколько комплектов угловых меток (по 4 шт.: ВЛ, ВП, НЛ, НП) печатать. */
  cornerSets: number;
  includeHeroPads: boolean;
  /** Сколько обводок 2×2, 3×3 и 4×4 обклеить (по 2 наклейки на обводку, без запасных). */
  sizeMarkerRings: SizeMarkerRingsConfig;
  /** Сохранять постоянные коды стандартного листа (1–35) для полной совместимости с уже наклеенными жетонами. */
  keepStandardIds: boolean;
}

export interface AllocatedStickerItem {
  token: TokenDef;
  tier: 'protected' | 'extended';
  displayNumber: number | null;
  subtitle: string;
}

export interface AllocatedMarkerSheet {
  items: AllocatedStickerItem[];
  /** Токены, чьи коды/описания отличаются от стандартного словаря (сохраняются для распознавания камерой). */
  customTokens: TokenDef[];
  protectedUsed: number;
  protectedMax: number;
  extendedUsed: number;
  totalUsed: number;
  totalMax: number;
  exceedsProtected: boolean;
  overflowCount: number;
}

/** Стандартный готовый набор наклеек по умолчанию (1 лист A4). */
export function defaultMarkerSheetConfig(): MarkerSheetConfig {
  return {
    groups: [
      { id: 'skulls', icon: 'skull', label: 'Череп', count: 7, startNumber: 1, numbered: true },
      { id: 'ghouls', icon: 'ghoul', label: 'Гуль', count: 7, startNumber: 1, numbered: true },
      { id: 'boss', icon: 'crown', label: 'Корона босса', count: 1, startNumber: 1, numbered: false },
    ],
    classIcons: CORE_CLASS_TOKENS.map((t) => t.icon),
    diameterMm: GEOM_MM.token.diameter,
    cornerSets: 1,
    includeHeroPads: true,
    sizeMarkerRings: { 2: 3, 3: 1, 4: 1 },
    keepStandardIds: true,
  };
}

/** Распределяет постоянные и расширенные 16-сегментные коды под пользовательский набор наклеек. */
export function allocateMarkerSheet(config: MarkerSheetConfig): AllocatedMarkerSheet {
  const items: AllocatedStickerItem[] = [];
  const customTokens: TokenDef[] = [];
  const usedIds = new Set<number>();

  const defaultById = new Map<number, TokenDef>(CODEBOOK.tokens.map((t) => [t.id, t]));
  const defaultClassByIcon = new Map<string, TokenDef>(ALL_CLASS_TOKENS.map((t) => [t.icon, t]));

  // Сначала резервируем все стандартные 35 ID (при keepStandardIds) и выбранные доп. классы,
  // чтобы новые пользовательские группы случайно не заняли ID старых наклеенных жетонов.
  const reservedIds = new Set<number>();
  if (config.keepStandardIds) {
    for (const t of CODEBOOK.tokens) {
      if (t.sheet) reservedIds.add(t.id);
    }
  }
  const chosenClassIcons = [...new Set(config.classIcons)].filter((icon) => defaultClassByIcon.has(icon));
  for (const icon of chosenClassIcons) {
    const def = defaultClassByIcon.get(icon)!;
    reservedIds.add(def.id);
  }

  let protectedUsed = 0;
  let extendedUsed = 0;
  let overflowCount = 0;

  const takeFreeSlot = (): { id: number; bits: number; tier: 'protected' | 'extended' } | null => {
    for (let id = 0; id < PROTECTED_RING_COUNT; id++) {
      if (usedIds.has(id) || reservedIds.has(id)) continue;
      const def = defaultById.get(id)!;
      usedIds.add(id);
      return { id, bits: def.bits, tier: 'protected' };
    }
    for (let idx = 0; idx < EXTENDED_RING_BITS.length; idx++) {
      const id = PROTECTED_RING_COUNT + idx;
      if (usedIds.has(id)) continue;
      usedIds.add(id);
      return { id, bits: EXTENDED_RING_BITS[idx]!, tier: 'extended' };
    }
    return null;
  };

  // 1. Враги и нейтралы
  const matchingStandardEnemy = (icon: EnemyIconKey, num: number, numbered: boolean): TokenDef | null => {
    if (icon === 'skull' && numbered && num >= 1 && num <= 7) return defaultById.get(num - 1) ?? null;
    if (icon === 'ghoul' && numbered && num >= 1 && num <= 7) return defaultById.get(7 + num - 1) ?? null;
    if (icon === 'crown' && (!numbered || num === 1)) return defaultById.get(14) ?? null;
    return null;
  };

  for (const group of config.groups) {
    const count = Math.max(0, Math.min(130, Math.round(Number(group.count) || 0)));
    const startNum = Math.max(1, Math.round(Number(group.startNumber) || 1));
    const preset = ENEMY_PRESET_BY_KEY.get(group.icon) ?? ENEMY_ICON_PRESETS[0]!;
    const baseLabel = (group.label || preset.label).trim() || preset.label;
    for (let i = 0; i < count; i++) {
      const num = startNum + i;
      const isCrownSingle = group.icon === 'crown' && count === 1 && !group.numbered;
      const std = matchingStandardEnemy(group.icon, num, group.numbered);
      if (std && !usedIds.has(std.id)) {
        usedIds.add(std.id);
        protectedUsed++;
        const label = group.numbered ? `${baseLabel} ${num}` : baseLabel;
        const tok: TokenDef = {
          ...std,
          label,
          short: isCrownSingle ? '★' : group.numbered ? String(num) : '★',
          accent: preset.accent,
        };
        items.push({ token: tok, tier: 'protected', displayNumber: group.numbered ? num : null, subtitle: label });
        if (tok.label !== std.label) customTokens.push(tok);
        continue;
      }

      const slot = takeFreeSlot();
      if (!slot) {
        overflowCount++;
        continue;
      }
      if (slot.tier === 'protected') protectedUsed++;
      else extendedUsed++;
      const label = group.numbered || count > 1 ? `${baseLabel} ${num}` : baseLabel;
      const tok: TokenDef = {
        id: slot.id,
        bits: slot.bits,
        group: group.icon,
        icon: group.icon,
        number: group.numbered || count > 1 ? num : null,
        label,
        short: group.numbered || count > 1 ? String(num) : '★',
        accent: preset.accent,
        sheet: false,
      };
      items.push({
        token: tok,
        tier: slot.tier,
        displayNumber: group.numbered || count > 1 ? num : null,
        subtitle: label,
      });
      customTokens.push(tok);
    }
  }

  // 2. Классы героев (всегда сохраняют свои родные ID из словаря)
  for (const icon of chosenClassIcons) {
    const def = defaultClassByIcon.get(icon)!;
    if (usedIds.has(def.id)) continue;
    usedIds.add(def.id);
    protectedUsed++;
    items.push({
      token: { ...def },
      tier: 'protected',
      displayNumber: null,
      subtitle: def.label,
    });
  }

  const totalUsed = protectedUsed + extendedUsed;
  return {
    items,
    customTokens,
    protectedUsed,
    protectedMax: PROTECTED_RING_COUNT,
    extendedUsed,
    totalUsed,
    totalMax: TOTAL_RING_COUNT,
    exceedsProtected: extendedUsed > 0 || overflowCount > 0,
    overflowCount,
  };
}

/** Преобразует hex-цвет `#rrggbb` в RGB 0..255. */
export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) || 0;
  const g = Number.parseInt(clean.slice(2, 4), 16) || 0;
  const b = Number.parseInt(clean.slice(4, 6), 16) || 0;
  return [r, g, b];
}
