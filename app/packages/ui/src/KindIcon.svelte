<script lang="ts" module>
  /**
   * Значки по виду записи — для тех записей, у которых нет своей иконки
   * (она была бы из набора самой программы Foundry, которого у нас нет).
   * Рисунки простые, линиями, в цветах темы.
   */
  const PATHS: Record<string, string> = {
    spell: 'M12 2 L14 10 L22 12 L14 14 L12 22 L10 14 L2 12 L10 10 Z',
    feat: 'M5 11 L12 5 L19 11 M5 18 L12 12 L19 18',
    action: 'M12 3 L21 12 L12 21 L3 12 Z M9 12 H15 M13 10 L15 12 L13 14',
    weapon: 'M19 3 L21 5 L10 16 L8 14 Z M6 13 L11 18 M4 20 L7.5 16.5',
    armor: 'M7 3 L12 6 L17 3 L20 7 L18 10 L18 20 L6 20 L6 10 L4 7 Z M12 6 V20',
    shield: 'M12 3 L20 6 V12 C20 17 16 20 12 21 C8 20 4 17 4 12 V6 Z M12 3 V21',
    consumable: 'M10 3 H14 M10.5 3 V9 L5 19 C4.5 20 5 21 6 21 H18 C19 21 19.5 20 19 19 L13.5 9 V3 M8 15 H16',
    equipment: 'M12 8 a4 4 0 1 0 0.01 0 M12 2 V5 M12 19 V22 M2 12 H5 M19 12 H22 M5 5 L7 7 M17 17 L19 19 M5 19 L7 17 M17 7 L19 5',
    ammo: 'M4 20 L18 6 M12 6 H18 V12 M4 20 V16 M4 20 H8',
    treasure: 'M6 4 H18 L22 9 L12 21 L2 9 Z M2 9 H22 M9 4 L7 9 L12 21 L17 9 L15 4',
    backpack: 'M8 7 V5 a4 4 0 0 1 8 0 V7 M5 7 H19 L20 20 H4 Z M9 12 H15',
    kit: 'M3 8 L12 4 L21 8 V17 L12 21 L3 17 Z M3 8 L12 12 L21 8 M12 12 V21',
    creature: 'M6 4 C5 10 6 15 9 20 M12 3 C11 10 12 15 14 21 M18 4 C17 10 17.5 14 19 19',
    hazard: 'M12 3 L22 20 H2 Z M12 9 V14 M12 17 V17.5',
    vehicle: 'M12 3 a9 9 0 1 0 0.01 0 M12 3 V21 M3 12 H21 M5.6 5.6 L18.4 18.4 M18.4 5.6 L5.6 18.4',
    character: 'M12 4 a4 4 0 1 0 0.01 0 M4 21 C4 16 8 14 12 14 C16 14 20 16 20 21',
    familiar: 'M5 4 L8 9 M19 4 L16 9 M6 9 C4 13 6 20 12 20 C18 20 20 13 18 9 Z M9.5 13 V13.5 M14.5 13 V13.5',
    ancestry: 'M8 5 a3 3 0 1 0 0.01 0 M16 5 a3 3 0 1 0 0.01 0 M2 20 C2 15 5 13 8 13 C10 13 11 13.5 12 14.5 C13 13.5 14 13 16 13 C19 13 22 15 22 20',
    heritage: 'M5 19 C5 9 12 5 20 4 C19 12 15 19 5 19 Z M5 19 L14 10',
    background: 'M6 4 H18 V17 a3 3 0 0 1 -3 3 H7 a3 3 0 0 1 -3 -3 V16 H14 V17 M9 8 H15 M9 11 H15',
    class: 'M6 3 H18 V20 L12 16 L6 20 Z M9 8 H15',
    deity: 'M12 8 a4 4 0 1 0 0.01 0 M12 2 V4 M12 20 V22 M2 12 H4 M20 12 H22 M4.9 4.9 L6.3 6.3 M17.7 17.7 L19.1 19.1 M4.9 19.1 L6.3 17.7 M17.7 6.3 L19.1 4.9',
    condition: 'M2 12 H7 L9.5 6 L13.5 18 L16 12 H22',
    effect: 'M12 9 a3 3 0 1 0 0.01 0 M12 4 a8 8 0 1 0 0.01 0',
    journal: 'M5 4 H17 a2 2 0 0 1 2 2 V20 H7 a2 2 0 0 1 -2 -2 Z M5 18 a2 2 0 0 1 2 -2 H19 M9 8 H15',
    table: 'M4 4 H20 V20 H4 Z M8 8 V8.5 M16 8 V8.5 M12 12 V12.5 M8 16 V16.5 M16 16 V16.5',
  };

  export interface KindIconTone {
    bgTop: string;
    bgBottom: string;
    border: string;
    stroke: string;
  }

  const TONES: Record<string, KindIconTone> = {
    spell: { bgTop: '#1d1933', bgBottom: '#0e0c18', border: '#3e3564', stroke: '#bca8f0' },
    weapon: { bgTop: '#2c1d16', bgBottom: '#140d0a', border: '#573a2c', stroke: '#e2a37c' },
    ammo: { bgTop: '#2c1d16', bgBottom: '#140d0a', border: '#573a2c', stroke: '#e2a37c' },
    armor: { bgTop: '#172430', bgBottom: '#0b1117', border: '#324b60', stroke: '#97bddb' },
    shield: { bgTop: '#172430', bgBottom: '#0b1117', border: '#324b60', stroke: '#97bddb' },
    consumable: { bgTop: '#102b27', bgBottom: '#081513', border: '#245951', stroke: '#70cbbd' },
    equipment: { bgTop: '#292212', bgBottom: '#131008', border: '#534525', stroke: '#e0be6e' },
    backpack: { bgTop: '#292212', bgBottom: '#131008', border: '#534525', stroke: '#e0be6e' },
    kit: { bgTop: '#292212', bgBottom: '#131008', border: '#534525', stroke: '#e0be6e' },
    treasure: { bgTop: '#292212', bgBottom: '#131008', border: '#534525', stroke: '#e0be6e' },
    feat: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    action: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    class: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    ancestry: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    heritage: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    background: { bgTop: '#122d1f', bgBottom: '#0a160f', border: '#29563d', stroke: '#d4b86a' },
    character: { bgTop: '#153425', bgBottom: '#0a1912', border: '#2f684c', stroke: '#8ad4a8' },
    familiar: { bgTop: '#153425', bgBottom: '#0a1912', border: '#2f684c', stroke: '#8ad4a8' },
    creature: { bgTop: '#2e1719', bgBottom: '#150b0c', border: '#5b2e33', stroke: '#e38c86' },
    hazard: { bgTop: '#2e1719', bgBottom: '#150b0c', border: '#5b2e33', stroke: '#e38c86' },
    vehicle: { bgTop: '#2e1719', bgBottom: '#150b0c', border: '#5b2e33', stroke: '#e38c86' },
    condition: { bgTop: '#2c2112', bgBottom: '#140f08', border: '#574224', stroke: '#e5b570' },
    effect: { bgTop: '#2c2112', bgBottom: '#140f08', border: '#574224', stroke: '#e5b570' },
    deity: { bgTop: '#251b29', bgBottom: '#120d14', border: '#4c3854', stroke: '#d2ace0' },
    journal: { bgTop: '#251b29', bgBottom: '#120d14', border: '#4c3854', stroke: '#d2ace0' },
    table: { bgTop: '#251b29', bgBottom: '#120d14', border: '#4c3854', stroke: '#d2ace0' },
  };

  /** У снаряжения значок зависит от вида предмета, у остального — от раздела. */
  export function kindIconPath(kind: string, type?: string | null): string {
    return PATHS[kind === 'equipment' && type ? type : kind] ?? PATHS[kind] ?? PATHS['equipment']!;
  }

  /** Спокойный цветовой оттенок заглушки по виду записи, чтобы списки читались быстрее. */
  export function kindIconTone(kind: string, type?: string | null): KindIconTone {
    return TONES[kind === 'equipment' && type ? type : kind] ?? TONES[kind] ?? TONES['equipment']!;
  }
</script>

<script lang="ts">
  interface Props {
    kind: string;
    type?: string | null;
    size?: number;
  }

  let { kind, type = null, size = 32 }: Props = $props();
  const tone = $derived(kindIconTone(kind, type));
</script>

<span
  class="tile"
  style:width="{size}px"
  style:height="{size}px"
  style:--tile-top={tone.bgTop}
  style:--tile-bot={tone.bgBottom}
  style:--tile-border={tone.border}
  style:--tile-stroke={tone.stroke}
>
  <svg viewBox="0 0 24 24" width={size * 0.66} height={size * 0.66} aria-hidden="true">
    <path d={kindIconPath(kind, type)} />
  </svg>
</span>

<style>
  .tile {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    border-radius: 5px;
    background: linear-gradient(160deg, var(--tile-top, var(--green-dark)) 0%, var(--tile-bot, var(--bg-inset)) 100%);
    border: 1px solid var(--tile-border, var(--line-strong));
  }

  path {
    fill: none;
    stroke: var(--tile-stroke, var(--gold));
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
