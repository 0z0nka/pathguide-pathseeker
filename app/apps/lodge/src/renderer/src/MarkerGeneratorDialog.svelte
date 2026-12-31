<script lang="ts">
  import {
    ALL_CLASS_TOKENS,
    CODEBOOK,
    CORE_CLASS_TOKENS,
    ENEMY_ICON_PRESETS,
    allocateMarkerSheet,
    defaultMarkerSheetConfig,
    type EnemyIconKey,
    type MarkerGroupSpec,
    type MarkerSheetConfig,
  } from '@lodge/core/vision';

  interface Props {
    onclose: () => void;
  }

  let { onclose }: Props = $props();

  let config = $state<MarkerSheetConfig>(defaultMarkerSheetConfig());
  let exporting = $state(false);
  let status = $state('');
  let statusError = $state(false);

  const allocated = $derived(allocateMarkerSheet(config));
  const pctProtected = $derived(Math.min(100, Math.round((allocated.protectedUsed / Math.max(1, allocated.protectedMax)) * 100)));
  const pctTotal = $derived(Math.min(100, Math.round((allocated.totalUsed / Math.max(1, allocated.totalMax)) * 100)));
  const sizeStickersCount = $derived(
    Math.max(0, Math.round(config.sizeMarkerRings[2] || 0)) +
      Math.max(0, Math.round(config.sizeMarkerRings[3] || 0)) +
      Math.max(0, Math.round(config.sizeMarkerRings[4] || 0)),
  );
  const selectedSizeDefs = $derived(
    CODEBOOK.sizeMarkers.filter((sm) => Math.max(0, Math.round(config.sizeMarkerRings[sm.size] || 0)) > 0),
  );
  const hasAnythingToPrint = $derived(
    allocated.items.length > 0 || config.cornerSets > 0 || config.includeHeroPads || sizeStickersCount > 0,
  );

  function setOnlyExtrasPreset(): void {
    config = {
      ...config,
      groups: [],
      classIcons: [],
      cornerSets: 2,
      includeHeroPads: false,
      sizeMarkerRings: { 2: 3, 3: 1, 4: 1 },
    };
    status = 'Выбран лист только с уголками (2 комплекта) и обводками (3 / 1 / 1).';
    statusError = false;
  }

  function addGroup(): void {
    const usedIcons = new Set(config.groups.map((g) => g.icon));
    const pick = ENEMY_ICON_PRESETS.find((p) => !usedIcons.has(p.key)) ?? ENEMY_ICON_PRESETS[0]!;
    const next: MarkerGroupSpec = {
      id: `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      icon: pick.key,
      label: pick.label.split(' / ')[0]!,
      count: 5,
      startNumber: 1,
      numbered: pick.numbered,
    };
    config.groups = [...config.groups, next];
  }

  function removeGroup(id: string): void {
    config.groups = config.groups.filter((g) => g.id !== id);
  }

  function onPresetChange(grp: MarkerGroupSpec, key: EnemyIconKey): void {
    const preset = ENEMY_ICON_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    grp.icon = key;
    grp.label = preset.label.split(' / ')[0]!;
    grp.numbered = preset.numbered;
  }

  function toggleClass(icon: string): void {
    if (config.classIcons.includes(icon)) {
      config.classIcons = config.classIcons.filter((c) => c !== icon);
    } else {
      config.classIcons = [...config.classIcons, icon];
    }
  }

  function ringPath(bits: number, r0 = 7.4, r1 = 10.3): string {
    const parts: string[] = [];
    for (let k = 0; k < 16; k++) {
      if (((bits >>> k) & 1) === 0) continue;
      const a0 = (k * 22.5 * Math.PI) / 180;
      const a1 = ((k + 1) * 22.5 * Math.PI) / 180;
      const x0o = (Math.cos(a0) * r1).toFixed(2);
      const y0o = (Math.sin(a0) * r1).toFixed(2);
      const x1o = (Math.cos(a1) * r1).toFixed(2);
      const y1o = (Math.sin(a1) * r1).toFixed(2);
      const x1i = (Math.cos(a1) * r0).toFixed(2);
      const y1i = (Math.sin(a1) * r0).toFixed(2);
      const x0i = (Math.cos(a0) * r0).toFixed(2);
      const y0i = (Math.sin(a0) * r0).toFixed(2);
      parts.push(`M ${x0o} ${y0o} A ${r1} ${r1} 0 0 1 ${x1o} ${y1o} L ${x1i} ${y1i} A ${r0} ${r0} 0 0 0 ${x0i} ${y0i} Z`);
    }
    return parts.join(' ');
  }

  async function exportPdf(): Promise<void> {
    exporting = true;
    status = '';
    statusError = false;
    try {
      const res = await window.lodge.markersExportPdf($state.snapshot(config) as MarkerSheetConfig);
      if (res.canceled) {
        status = '';
      } else if (res.ok) {
        status = `Готово: ${res.pageCount} стр. A4 (1:1). Новые коды сразу добавлены в распознаватель Ложи.`;
      } else {
        statusError = true;
        status = res.error ?? 'Не удалось сохранить PDF.';
      }
    } finally {
      exporting = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />

<div class="mg-shade" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="mg-modal" role="dialog" aria-label="Генератор наклеек-меток и печатного PDF">
    <header class="mg-head">
      <div>
        <h3>Генератор наклеек-меток для карты (A4, 1:1)</h3>
        <span class="dim small">Гибкий набор: жетоны, комплекты уголков для двухсторонних карт, подложки и нужное число наклеек для обводок 2×2 / 3×3 / 4×4</span>
      </div>
      <div class="head-actions">
        <button class="small" onclick={setOnlyExtrasPreset}>
          Только уголки и обводки
        </button>
        <button class="small" onclick={() => { config = defaultMarkerSheetConfig(); status = 'Возвращён стандартный набор (35 жетонов, 1 комплект уголков, 1 лист A4).'; statusError = false; }}>
          Стандартный набор
        </button>
        <button class="plain close-btn" onclick={onclose} title="Закрыть (Esc)">✕</button>
      </div>
    </header>

    <div class="mg-body">
      <div class="mg-left">
        <!-- Индикатор запаса уникальных кодов -->
        <section class="card meter-card" class:warn={allocated.exceedsProtected} class:bad={allocated.overflowCount > 0}>
          <div class="meter-row">
            <strong>Занято кодов: {allocated.totalUsed}</strong>
            <span class="dim small">макс. защита от бликов: до {allocated.protectedMax} · всего доступно: {allocated.totalMax}</span>
          </div>
          <div class="meter-bar">
            <div class="fill protected" style:width="{pctProtected}%"></div>
            {#if allocated.extendedUsed > 0}
              <div class="fill extended" style:width="{Math.max(0, pctTotal - pctProtected)}%"></div>
            {/if}
          </div>
          {#if allocated.overflowCount > 0}
            <p class="msg bad">Не хватило уникальных кодов на {allocated.overflowCount} шт.! Уменьшите количество жетонов до {allocated.totalMax}.</p>
          {:else if allocated.exceedsProtected}
            <p class="msg warn">Вы вышли за диапазон максимальной защиты (45 жетонов): добавлено {allocated.extendedUsed} жетонов из расширенного запаса (до {allocated.totalMax}). Они распознаются точно, но чуть чувствительнее к сильным бликам.</p>
          {:else}
            <p class="msg ok">Все жетоны в зоне максимальной защиты — камера исправляет ошибку даже при блике или тени на одном зубце.</p>
          {/if}
        </section>

        <!-- Группы врагов и нейтралов -->
        <section class="card">
          <div class="sec-head">
            <h4>Группы врагов и нейтралов</h4>
            <button class="small primary" onclick={addGroup}>+ Добавить группу</button>
          </div>
          <div class="groups">
            {#each config.groups as grp (grp.id)}
              <div class="grp-row">
                <select value={grp.icon} onchange={(e) => onPresetChange(grp, e.currentTarget.value as EnemyIconKey)}>
                  {#each ENEMY_ICON_PRESETS as preset (preset.key)}
                    <option value={preset.key}>{preset.label}</option>
                  {/each}
                </select>
                <input type="text" class="grp-label" bind:value={grp.label} maxlength="32" placeholder="Подпись" />
                <label class="num-lbl" title="Количество наклеек в группе">
                  <span>шт.</span>
                  <input type="number" min="1" max="60" bind:value={grp.count} />
                </label>
                <label class="num-lbl" title="С какого номера начинать">
                  <span>с №</span>
                  <input type="number" min="1" max="99" bind:value={grp.startNumber} disabled={!grp.numbered} />
                </label>
                <label class="chk-lbl" title="Показывать цифру внутри кольца">
                  <input type="checkbox" bind:checked={grp.numbered} />
                  <span>№</span>
                </label>
                <button class="plain small" title="Убрать группу" onclick={() => removeGroup(grp.id)}>✕</button>
              </div>
            {:else}
              <p class="dim small">Групп врагов нет — нажмите «+ Добавить группу».</p>
            {/each}
          </div>
        </section>

        <!-- Классы героев -->
        <section class="card">
          <div class="sec-head">
            <h4>Классы героев ({config.classIcons.length} / {ALL_CLASS_TOKENS.length})</h4>
            <div class="quick-btns">
              <button class="small" onclick={() => (config.classIcons = CORE_CLASS_TOKENS.map((t) => t.icon))}>Основные 20</button>
              <button class="small" onclick={() => (config.classIcons = ALL_CLASS_TOKENS.map((t) => t.icon))}>Все 30</button>
              <button class="small plain" onclick={() => (config.classIcons = [])}>Очистить</button>
            </div>
          </div>
          <div class="class-grid">
            {#each ALL_CLASS_TOKENS as cls (cls.icon)}
              <button
                type="button"
                class="cls-chip"
                class:active={config.classIcons.includes(cls.icon)}
                onclick={() => toggleClass(cls.icon)}
              >
                <span class="short">{cls.short}</span>
                <span>{cls.label}</span>
              </button>
            {/each}
          </div>
        </section>

        <!-- Дополнительные блоки листа -->
        <section class="card">
          <h4>Параметры листа печати</h4>
          <div class="opts-grid">
            <label class="num-opt">
              <span>Диаметр наклейки (под жетон 25 мм — 24 мм)</span>
              <input type="number" min="20" max="30" step="0.5" bind:value={config.diameterMm} />
              <span>мм</span>
            </label>
            <label class="num-opt">
              <span>Комплектов угловых меток (по 4 шт.: ВЛ, ВП, НЛ, НП)</span>
              <input type="number" min="0" max="10" step="1" bind:value={config.cornerSets} />
              <span class="dim small">= {Math.max(0, Math.round(config.cornerSets || 0)) * 4} шт. (для двухсторонней карты — 2)</span>
            </label>
            <label class="check"><input type="checkbox" bind:checked={config.includeHeroPads} /><span>5 цветных подложек для минек (24,5 × 24,5 мм)</span></label>
            <div class="rings-block">
              <div class="rings-head">
                <span class="rings-title">Обводки крупных существ (кольцевые «бублики» Ø 48 / 73 / 98 мм, по 1 на обводку)</span>
                <div class="quick-btns">
                  <button type="button" class="small" onclick={() => (config.sizeMarkerRings = { 2: 3, 3: 1, 4: 1 })}>3 / 1 / 1</button>
                  <button type="button" class="small plain" onclick={() => (config.sizeMarkerRings = { 2: 0, 3: 0, 4: 0 })}>0 / 0 / 0</button>
                </div>
              </div>
              <div class="rings-row">
                <label class="ring-opt">
                  <span>2×2:</span>
                  <input type="number" min="0" max="30" step="1" bind:value={config.sizeMarkerRings[2]} />
                  <span class="dim small">Ø 48 мм</span>
                </label>
                <label class="ring-opt">
                  <span>3×3:</span>
                  <input type="number" min="0" max="30" step="1" bind:value={config.sizeMarkerRings[3]} />
                  <span class="dim small">Ø 73 мм</span>
                </label>
                <label class="ring-opt">
                  <span>4×4:</span>
                  <input type="number" min="0" max="30" step="1" bind:value={config.sizeMarkerRings[4]} />
                  <span class="dim small">Ø 98 мм</span>
                </label>
              </div>
              <span class="dim small">Всего кольцевых наклеек-«бубликов»: {sizeStickersCount} шт. (вырез 25 мм в центре)</span>
            </div>
            <label class="check"><input type="checkbox" bind:checked={config.keepStandardIds} /><span>Не пересекаться со стандартным листом (постоянные коды 1–35)</span></label>
          </div>
        </section>
      </div>

      <aside class="mg-right">
        <h4>Предпросмотр ({allocated.items.length > 0 ? `${allocated.items.length} жетонов` : 'вспомогательный лист'})</h4>
        {#if allocated.items.length === 0}
          <div class="extras-summary">
            <p class="dim small">Круглые жетоны не выбраны — в PDF попадут только вспомогательные метки:</p>
            <ul>
              <li>Угловые метки: <b>{Math.max(0, Math.round(config.cornerSets || 0))} компл.</b> ({Math.max(0, Math.round(config.cornerSets || 0)) * 4} шт.)</li>
              <li>Цветные подложки минек: <b>{config.includeHeroPads ? '5 шт.' : 'нет'}</b></li>
              <li>Обводки 2×2 (Ø 48 мм): <b>{Math.max(0, Math.round(config.sizeMarkerRings[2] || 0))} шт.</b></li>
              <li>Обводки 3×3 (Ø 73 мм): <b>{Math.max(0, Math.round(config.sizeMarkerRings[3] || 0))} шт.</b></li>
              <li>Обводки 4×4 (Ø 98 мм): <b>{Math.max(0, Math.round(config.sizeMarkerRings[4] || 0))} шт.</b></li>
            </ul>
          </div>
        {:else}
          <div class="preview-grid">
            {#each allocated.items as it (`${it.token.id}-${it.subtitle}`)}
              <div class="tok-preview" class:extended={it.tier === 'extended'} title="{it.subtitle} · {it.tier === 'protected' ? 'максимальная защита' : 'расширенный код'}">
                <svg viewBox="-13 -13 26 26" width="52" height="52">
                  <circle r="12" fill="#fff" stroke="#9aa39d" stroke-width="0.4" />
                  <circle r="10.75" fill="none" stroke="#000" stroke-width="0.9" />
                  <path d={ringPath(it.token.bits)} fill="#000" />
                  <circle r="6.65" fill={it.token.group === 'crown' ? '#f8efd2' : '#fff'} stroke={it.token.accent} stroke-width="0.8" />
                  <text y="2.2" text-anchor="middle" font-size="6.2" font-weight="700" fill="#18201b">
                    {it.token.group === 'class' ? it.token.short : it.displayNumber ?? '★'}
                  </text>
                </svg>
                <span class="tok-name">{it.subtitle}{it.tier === 'extended' ? ' *' : ''}</span>
              </div>
            {/each}
          </div>
        {/if}

        {#if selectedSizeDefs.length > 0}
          <div class="donut-preview-wrap">
            <div class="dim small">Обводки («бублики»):</div>
            <div class="preview-grid">
              {#each selectedSizeDefs as sm (sm.size)}
                {@const cnt = Math.max(0, Math.round(config.sizeMarkerRings[sm.size] || 0))}
                <div class="tok-preview" title="Обводка {sm.label} ({sm.outerDiameterMm} мм) — {cnt} шт.">
                  <svg viewBox="-26 -26 52 52" width="54" height="54">
                    <circle r="24" fill="#fff" stroke="#9aa39d" stroke-width="0.7" />
                    <circle r="20.4" fill="none" stroke="#000" stroke-width="1.2" />
                    <path d={ringPath(sm.bits, 15.4, 19.8)} fill="#000" />
                    <circle r="14.8" fill="none" stroke="#000" stroke-width="1.2" />
                    <circle r="12.7" fill="#fff" stroke="#9aa39d" stroke-width="0.6" stroke-dasharray="2 2" />
                    <text y="2.4" text-anchor="middle" font-size="7.2" font-weight="700" fill="#5b635d">{sm.label}</text>
                  </svg>
                  <span class="tok-name">{sm.label} · {cnt} шт.</span>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </aside>
    </div>

    <footer class="mg-foot">
      <div class="foot-msg">
        {#if status}
          <span class:err={statusError}>{status}</span>
        {:else}
          <span class="dim small">При печати выберите «Реальный размер» / «Масштаб 100%» и проверьте линейку 5 см.</span>
        {/if}
      </div>
      <div class="foot-actions">
        <button class="plain" onclick={onclose}>Закрыть</button>
        <button class="primary" disabled={exporting || !hasAnythingToPrint || allocated.overflowCount > 0} onclick={() => void exportPdf()}>
          {exporting ? 'Создаю PDF…' : 'Сохранить PDF для печати (A4, 1:1)…'}
        </button>
      </div>
    </footer>
  </div>
</div>

<style>
  .mg-shade {
    position: fixed;
    inset: 0;
    z-index: 65;
    background: rgba(0, 0, 0, 0.74);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .mg-modal {
    width: min(1240px, 98vw);
    height: min(860px, 94vh);
    background: var(--bg);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.75);
  }

  .mg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line-strong);
  }

  .mg-head h3 {
    margin: 0;
    font-size: 16px;
    color: var(--gold-bright);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .close-btn {
    font-size: 18px;
    padding: 2px 8px;
  }

  .mg-body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 340px;
  }

  .mg-left {
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .mg-right {
    border-left: 1px solid var(--line);
    background: var(--bg-raised);
    padding: 12px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mg-right h4,
  .card h4 {
    margin: 0;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .card {
    background: var(--bg-panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .meter-card.warn {
    border-color: #d9a441;
  }

  .meter-card.bad {
    border-color: var(--bad);
  }

  .meter-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }

  .meter-bar {
    position: relative;
    height: 10px;
    border-radius: 99px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    overflow: hidden;
    display: flex;
  }

  .fill.protected {
    background: var(--hp-good);
    height: 100%;
  }

  .fill.extended {
    background: #d9a441;
    height: 100%;
  }

  .msg {
    margin: 0;
    font-size: 12px;
  }

  .msg.ok {
    color: #7ee7a8;
  }

  .msg.warn {
    color: #ffd166;
  }

  .msg.bad {
    color: #ff8e82;
  }

  .sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .quick-btns {
    display: flex;
    gap: 6px;
  }

  .groups {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .grp-row {
    display: grid;
    grid-template-columns: 160px 1fr 78px 78px 46px 30px;
    gap: 6px;
    align-items: center;
  }

  .grp-row select,
  .grp-label,
  .num-lbl input,
  .num-opt input {
    padding: 4px 6px;
    font-size: 13px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    color: var(--text);
  }

  .num-lbl {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .num-lbl input {
    width: 48px;
  }

  .chk-lbl {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 12px;
  }

  .class-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .cls-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    font-size: 12px;
    border-radius: 99px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text-dim);
  }

  .cls-chip.active {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 16%, var(--bg-panel));
    color: var(--text);
  }

  .cls-chip .short {
    font-weight: 700;
    color: var(--gold-bright);
    font-size: 10.5px;
  }

  .opts-grid {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .num-opt {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .num-opt input {
    width: 68px;
  }

  .rings-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg-inset);
  }

  .rings-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .rings-title {
    font-size: 12.5px;
    font-weight: 600;
  }

  .rings-row {
    display: flex;
    gap: 14px;
    flex-wrap: wrap;
  }

  .ring-opt {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12.5px;
  }

  .ring-opt input {
    width: 54px;
    padding: 4px 6px;
    font-size: 13px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    color: var(--text);
  }

  .extras-summary {
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--bg-inset);
    font-size: 12.5px;
  }

  .extras-summary p {
    margin: 0 0 8px;
  }

  .extras-summary ul {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    cursor: pointer;
  }

  .preview-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .donut-preview-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }

  .tok-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 6px 4px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--bg-inset);
  }

  .tok-preview.extended {
    border-color: #d9a441;
  }

  .tok-name {
    font-size: 10.5px;
    color: var(--text-dim);
    text-align: center;
    line-height: 1.15;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mg-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-top: 1px solid var(--line-strong);
  }

  .foot-msg .err {
    color: var(--bad);
  }

  .foot-actions {
    display: flex;
    gap: 8px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
