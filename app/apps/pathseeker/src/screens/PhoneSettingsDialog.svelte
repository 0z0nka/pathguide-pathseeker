<script lang="ts">
  import { backStack } from '@lodge/ui';
  import { game } from '../lib/game.svelte';
  import { workshop } from '../lib/workshop.svelte';

  interface Props {
    onclose: () => void;
  }

  let { onclose }: Props = $props();

  const COLLAPSED_KEY = 'pathseeker.settings.collapsed';
  type CategoryId = 'rolls' | 'alerts' | 'combat' | 'character';

  function loadCollapsed(): CategoryId[] {
    try {
      const raw = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter((x): x is CategoryId => x === 'rolls' || x === 'alerts' || x === 'combat' || x === 'character');
    } catch {
      return [];
    }
  }

  let collapsed = $state<CategoryId[]>(loadCollapsed());

  function isOpen(id: CategoryId): boolean {
    return !collapsed.includes(id);
  }

  function toggleCategory(id: CategoryId): void {
    collapsed = collapsed.includes(id) ? collapsed.filter((x) => x !== id) : [...collapsed, id];
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsed));
    } catch {
      // не сохранилось — остаётся в рамках текущего открытия
    }
  }

  $effect(() => backStack.push(onclose));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="modal" role="dialog" aria-modal="true" aria-label="Настройки">
    <header>
      <h3>Настройки</h3>
      <button type="button" class="close" aria-label="Закрыть" onclick={onclose}>✕</button>
    </header>

    <section class="cat">
      <button type="button" class="cat-head" aria-expanded={isOpen('rolls')} onclick={() => toggleCategory('rolls')}>
        <span>Броски и проверки</span>
        <span class="cat-arrow">{isOpen('rolls') ? '▾' : '▸'}</span>
      </button>
      {#if isOpen('rolls')}
        <div class="cat-body">
          <label class="setting">
            <span class="st-text">
              <span>Автобросок кубиков</span>
              <span class="dim small">Обычные броски и запросы Ведущего кидаются сразу без окна ввода (кроме проверок хода, снятых ниже). Долгое нажатие откроет окно, а выбор варианта или сложности останется.</span>
            </span>
            <input type="checkbox" checked={game.settings.autoRoll} onchange={(e) => game.setSetting('autoRoll', e.currentTarget.checked)} />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Автопроверка прекращения прод. урона</span>
              <span class="dim small">Чистая проверка прекращения продолжительного урона в конце хода бросается сама в журнал. Если снять — телефон попросит ввести кубик даже при включённом «Автоброске».</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.autoPersistentRecovery}
              onchange={(e) => game.setSetting('autoPersistentRecovery', e.currentTarget.checked)}
            />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Автопроверка восстановления при смерти</span>
              <span class="dim small">Чистая проверка «При смерти» в начале хода бросается сама в журнал. Если снять — телефон попросит ввести кубик даже при включённом «Автоброске».</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.autoDyingRecovery}
              onchange={(e) => game.setSetting('autoDyingRecovery', e.currentTarget.checked)}
            />
          </label>
        </div>
      {/if}
    </section>

    <section class="cat">
      <button type="button" class="cat-head" aria-expanded={isOpen('alerts')} onclick={() => toggleCategory('alerts')}>
        <span>Уведомления и напоминания</span>
        <span class="cat-arrow">{isOpen('alerts') ? '▾' : '▸'}</span>
      </button>
      {#if isOpen('alerts')}
        <div class="cat-body">
          <label class="setting">
            <span class="st-text">
              <span>Вибрация при изменениях</span>
              <span class="dim small">Вибрировать, когда Ведущий меняет лист или наступает твой ход.</span>
            </span>
            <input type="checkbox" checked={game.settings.vibrate} onchange={(e) => game.setSetting('vibrate', e.currentTarget.checked)} />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Оповещения о ходе</span>
              <span class="dim small">Показывать уведомление «Твой ход» и «Ты следующий» в фоне.</span>
            </span>
            <input type="checkbox" checked={game.settings.turnAlerts} onchange={(e) => game.setSetting('turnAlerts', e.currentTarget.checked)} />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Напоминать о поддержании заклинаний</span>
              <span class="dim small">Показывать всплывающую подсказку в начале твоего хода, если у тебя есть активное поддерживаемое заклинание.</span>
            </span>
            <input type="checkbox" checked={game.settings.sustainReminders} onchange={(e) => game.setSetting('sustainReminders', e.currentTarget.checked)} />
          </label>
        </div>
      {/if}
    </section>

    <section class="cat">
      <button type="button" class="cat-head" aria-expanded={isOpen('combat')} onclick={() => toggleCategory('combat')}>
        <span>Бой и снаряжение</span>
        <span class="cat-arrow">{isOpen('combat') ? '▾' : '▸'}</span>
      </button>
      {#if isOpen('combat')}
        <div class="cat-body">
          <label class="setting">
            <span class="st-text">
              <span>Ронять предметы из рук при потере сознания</span>
              <span class="dim small">Когда персонаж теряет сознание или падает в «При смерти», предметы в руках автоматически переходят в статус «брошено» (по правилам PF2e). Поднятый щит опускается всегда.</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.dropHeldOnUnconscious}
              onchange={(e) => game.setSetting('dropHeldOnUnconscious', e.currentTarget.checked)}
            />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Учёт боеприпасов и перезарядки</span>
              <span class="dim small">Списывает стрелы/болты/пули (включая магические) и просит перезарядку дальнобойного оружия. По умолчанию работает мягко: предупреждает, но не блокирует выстрел.</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.trackAmmoReload}
              onchange={(e) => {
                game.setSetting('trackAmmoReload', e.currentTarget.checked);
                void workshop.refreshAmmoSettings();
              }}
            />
          </label>

          {#if game.settings.trackAmmoReload}
            <label class="setting nested">
              <span class="st-text">
                <span>Блокировать выстрел без патронов и перезарядки</span>
                <span class="dim small">Запрещает бросок атаки, пока оружие не перезаряжено или в инвентаре нет подходящих боеприпасов.</span>
              </span>
              <input
                type="checkbox"
                checked={game.settings.strictAmmoReload}
                onchange={(e) => {
                  game.setSetting('strictAmmoReload', e.currentTarget.checked);
                  void workshop.refreshAmmoSettings();
                }}
              />
            </label>
          {/if}

          <label class="setting">
            <span class="st-text">
              <span>Оставлять потраченные бомбы в списке (0 шт.)</span>
              <span class="dim small">Когда закончилась последняя бомба, оставляет её строку в списке ударов с пометкой 0 шт., чтобы не добавлять её заново.</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.keepSpentBombs}
              onchange={(e) => {
                game.setSetting('keepSpentBombs', e.currentTarget.checked);
                void workshop.refreshAmmoSettings();
              }}
            />
          </label>

          <label class="setting">
            <span class="st-text">
              <span>Автоматически тратить свитки, палочки и посохи</span>
              <span class="dim small">При сотворении заклинания с предмета сразу списывает свиток, дневной заряд палочки или заряды посоха. Если снять — предмет нужно будет списать вручную.</span>
            </span>
            <input
              type="checkbox"
              checked={game.settings.autoSpendItemSpells}
              onchange={(e) => game.setSetting('autoSpendItemSpells', e.currentTarget.checked)}
            />
          </label>
        </div>
      {/if}
    </section>

    <section class="cat">
      <button type="button" class="cat-head" aria-expanded={isOpen('character')} onclick={() => toggleCategory('character')}>
        <span>Персонаж</span>
        <span class="cat-arrow">{isOpen('character') ? '▾' : '▸'}</span>
      </button>
      {#if isOpen('character')}
        <div class="cat-body">
          <label class="setting">
            <span class="st-text">
              <span>Строгий конструктор</span>
              <span class="dim small">Запрещать недоступные черты, лишние навыки и чужие наследия.</span>
            </span>
            <input type="checkbox" checked={workshop.strict} onchange={(e) => workshop.setStrict(e.currentTarget.checked)} />
          </label>
        </div>
      {/if}
    </section>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 98;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0;
    background: rgba(0, 0, 0, 0.7);
  }

  .modal {
    width: min(560px, 100%);
    max-height: 85vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    border-radius: 16px 16px 0 0;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h3 {
    margin: 0;
    font-size: 17px;
  }

  .close {
    width: 34px;
    height: 34px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
  }

  .cat {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cat-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--bg-inset, var(--bg));
    color: var(--gold-bright);
    font-size: 13px;
    font-weight: 600;
    text-align: left;
  }

  .cat-arrow {
    color: var(--text-dim);
    font-size: 12px;
  }

  .cat-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .setting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .setting.nested {
    margin-left: 16px;
    border-left: 2px solid var(--gold);
  }

  .st-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
    line-height: 1.3;
  }
</style>
