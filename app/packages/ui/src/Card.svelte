<script lang="ts">
  import type { CardView } from '@lodge/data';
  import ItemIcon from './ItemIcon.svelte';
  import RichText from './RichText.svelte';
  import type { RichContext } from './rich-text';

  /** Карточка записи библиотеки: заклинание, черта, предмет, существо и всё остальное. */
  interface Props {
    card: CardView;
    context: RichContext;
    /** Страница журнала, к которой нужно прокрутить. */
    page?: string | null;
    onlink?: (uuid: string, rank?: number | null) => void;
    /** Для расходников без автоматики, открытых с листа: списать 1 шт. и закрыть карточку. */
    onconsume?: (() => void) | null;
    /** Для базовых действий: полоска быстрого запуска (или выбора ШМА 0 / −5 / −10) прямо внутри карточки. */
    basicAction?: { label: string; map?: boolean; busy?: boolean; onRun: (map: 0 | 1 | 2) => void } | null;
    /** Ручные кнопки заклинания без траты ячейки внутри открытой карточки (v0.5.4). */
    spellManualActions?: { label: string; title?: string; onRun: () => void }[] | null;
  }

  let { card, context, page = null, onlink, onconsume = null, basicAction = null, spellManualActions = null }: Props = $props();
  let host = $state<HTMLElement | null>(null);

  function forwardLink(uuid: string): void {
    const embedded = card.embeddedSpell;
    const resolved = context.links[uuid]?.uuid;
    const rank = embedded && (uuid === embedded.uuid || resolved === embedded.uuid) ? embedded.rank : null;
    onlink?.(uuid, rank);
  }

  /**
   * Журнал (описания классов, архетипов, родословных) — это десятки страниц. Показываем оглавление,
   * а текст рисуем только у открытых страниц: так и читать удобнее, и память не тратится впустую.
   */
  const paged = $derived(card.kind === 'journal' && card.blocks.length > 3);
  const hasSpellDuration = $derived(
    card.kind === 'spell' &&
      Boolean(card.uuid) &&
      card.blocks.some((b) => b.type === 'facts' && b.facts.some((f) => f.label === 'Длительность' && f.value.trim().length > 0)),
  );
  let openPages = $state<number[]>([]);

  $effect(() => {
    void card.uuid;
    const wanted = page ? card.blocks.findIndex((block) => block.title === page) : -1;
    openPages = wanted >= 0 ? [wanted] : [];
    if (!host) return;
    host.scrollTop = 0;
    if (wanted >= 0) {
      // Страница, на которую вела ссылка: ждём, пока она нарисуется, и прокручиваем к ней.
      requestAnimationFrame(() => host?.querySelector<HTMLElement>(`[data-page="${wanted}"]`)?.scrollIntoView({ block: 'start' }));
    }
  });

  function togglePage(index: number): void {
    openPages = openPages.includes(index) ? openPages.filter((item) => item !== index) : [...openPages, index];
  }
</script>

<article class="card" bind:this={host}>
  <header>
    <ItemIcon img={card.img} kind={card.kind} type={card.type} size={56} />
    <div class="titles">
      <h2>
        {card.name}{#if card.customEffect && context.actions?.cloneCustomEffect}<button type="button" class="apply-effect card-apply" title="Повесить этот эффект на выбранные цели с оставшейся длительностью" aria-label="Повесить эффект на цель" onclick={() => context.actions?.cloneCustomEffect?.()}>◎</button>{:else if card.actionEffect && context.actions?.actionEffect}<button type="button" class="apply-effect card-apply" title={`Наложить эффект: ${card.actionEffect.name}`} aria-label={`Наложить эффект: ${card.actionEffect.name}`} onclick={() => context.actions?.actionEffect?.(card.actionEffect!.itemId ?? null, card.actionEffect!.uuid ?? null, card.actionEffect!.name)}>◎</button>{:else if hasSpellDuration && context.actions?.effect}<button type="button" class="apply-effect card-apply" title="Повесить эффект заклинания на выбранную цель (или на себя)" aria-label="Повесить эффект заклинания" onclick={() => context.actions?.effect?.(card.uuid, card.name, 'effect')}>◎</button>{/if}
      </h2>
      {#if card.nameEn !== card.name}
        <div class="original">{card.nameEn}</div>
      {/if}
    </div>
    <div class="subtitle">{card.subtitle}</div>
  </header>

  {#if basicAction}
    <div class="card-consume-bar">
      {#if basicAction.map}
        <button type="button" class="card-consume-btn" disabled={basicAction.busy} onclick={() => basicAction?.onRun(0)}>{basicAction.label} (0)</button>
        <button type="button" class="card-consume-btn" disabled={basicAction.busy} onclick={() => basicAction?.onRun(1)}>−5</button>
        <button type="button" class="card-consume-btn" disabled={basicAction.busy} onclick={() => basicAction?.onRun(2)}>−10</button>
      {:else}
        <button type="button" class="card-consume-btn" disabled={basicAction.busy} onclick={() => basicAction?.onRun(0)}>{basicAction.label}</button>
      {/if}
    </div>
  {/if}

  {#if onconsume}
    <div class="card-consume-bar">
      <button type="button" class="card-consume-btn" onclick={() => onconsume?.()}>Использовать и списать 1 шт.</button>
    </div>
  {/if}

  {#if spellManualActions?.length}
    <div class="card-manual-bar">
      <span class="card-manual-label">Вручную (без траты ячейки):</span>
      {#each spellManualActions as act, idx (idx)}
        <button type="button" class="card-manual-btn" title={act.title ?? act.label} onclick={act.onRun}>{act.label}</button>
      {/each}
    </div>
  {/if}

  {#if card.traits.length > 0}
    <div class="traits">
      {#each card.traits as trait (trait.slug)}
        <span class="trait {trait.slug.startsWith('rarity-') ? trait.slug : ''}" class:size={trait.slug === 'size'} title={trait.description?.replace(/<[^>]+>/g, ' ') ?? ''}>
          {trait.label}
        </span>
      {/each}
    </div>
  {/if}

  {#each card.blocks as block, index (index)}
    {#if block.type === 'facts'}
      {#if block.title}<h3>{block.title}</h3>{/if}
      <dl class="facts">
        {#each block.facts as fact (fact.label + fact.value)}
          <div>
            <dt>{fact.label}</dt>
            <dd>
              {#if fact.glyph}<span class="glyph">{fact.glyph}</span>{/if}
              <RichText html={fact.value} {context} inline onlink={forwardLink} />
            </dd>
          </div>
        {/each}
      </dl>
    {:else if block.type === 'entries'}
      {#if block.title}<h3>{block.title}</h3>{/if}
      <div class="entries">
        {#each block.entries as entry, entryIndex (entryIndex)}
          <div class="entry">
            <span class="entry-name">{entry.name}</span>
            {#if entry.glyph}<span class="glyph">{entry.glyph}</span>{/if}
            {#if entry.line}<RichText html={entry.line} {context} inline onlink={forwardLink} />{/if}
            {#if entry.traits.length > 0}
              <span class="entry-traits">
                {#each entry.traits as trait (trait.slug)}
                  {@const tip = trait.description || context.labels.traits[trait.slug]?.description || trait.label}
                  <span class="trait" title={tip.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}>{trait.label.toLowerCase()}</span>
                {/each}
              </span>
            {/if}
            {#if entry.affliction && context.actions?.affliction}
              <button class="aff-apply-btn" title="Наложить этот недуг на персонажа" onclick={() => context.actions?.affliction?.(entry.affliction!)}>☠ Наложить недуг</button>
            {/if}
            {#if entry.html}
              <div class="entry-text"><RichText html={entry.html} {context} onlink={forwardLink} /></div>
            {/if}
          </div>
        {/each}
      </div>
    {:else if block.type === 'heighten'}
      <!-- Усиление отдельной рамкой; из листа — что действует на этом ранге. -->
      <section class="heighten" class:applied={block.applied === true} class:sheet={block.rank !== null}>
        <div class="heighten-head">
          <span class="heighten-title">{block.title}</span>
          {#if block.applied !== null}
            <span class="heighten-mark" class:on={block.applied}>{block.applied ? 'применено' : 'не применено'}</span>
          {/if}
        </div>
        {#if block.summary}
          <div class="heighten-summary"><RichText html={block.summary} {context} inline onlink={forwardLink} /></div>
        {:else if block.rank !== null}
          <div class="heighten-summary dim">{block.unit === 'level' ? `На ${block.rank} уровне усиления нет.` : `На ${block.rank} ранге усиления нет.`}</div>
        {/if}
        {#each block.rows as row, rowIndex (rowIndex)}
          <div class="heighten-row" class:active={row.active} class:muted={block.rank !== null && !row.active}>
            <b>{row.label || 'Усиление'}</b>
            <RichText html={row.html} {context} inline onlink={forwardLink} />
          </div>
        {/each}
      </section>
    {:else if paged}
      <div class="page" data-page={index}>
        <button class="page-title" class:open={openPages.includes(index)} onclick={() => togglePage(index)}>
          <span class="arrow">{openPages.includes(index) ? '▾' : '▸'}</span>{block.title ?? 'Без названия'}
        </button>
        {#if openPages.includes(index)}
          <div class="text"><RichText html={block.html} {context} onlink={forwardLink} /></div>
        {/if}
      </div>
    {:else}
      {#if block.title}<h3>{block.title}</h3>{/if}
      <div class="text"><RichText html={block.html} {context} onlink={forwardLink} /></div>
    {/if}
  {/each}

  <footer>
    {#if card.source}<span>{card.source}</span>{/if}
    {#if card.source && !card.remaster}<span class="tag">до ремастера</span>{/if}
    {#if card.translated === 0}<span class="tag">без перевода</span>{:else if card.translated === 1}<span class="tag">переведено только название</span>{/if}
  </footer>
</article>

<style>
  .card {
    height: 100%;
    overflow-y: auto;
    padding: 14px 18px 24px;
    line-height: 1.45;
  }

  /* На узком экране (телефон) подпись «Особенность класса 1» не помещается рядом с названием:
     она уходит на свою строку, а не наезжает на него. */
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--gold-dim);
  }

  .titles {
    flex: 1 1 190px;
    min-width: 0;
  }

  h2 {
    font-size: 22px;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }

  .apply-effect.card-apply {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 6px;
    padding: 0 6px;
    font-family: var(--font-body);
    font-size: 14px;
    font-weight: 400;
    line-height: 1.25;
    border: 1px solid var(--green-bright, #2fa866);
    border-radius: 10px;
    background: transparent;
    color: var(--green-bright, #2fa866);
    cursor: pointer;
    vertical-align: middle;
  }

  .apply-effect.card-apply:hover {
    background: var(--bg-raised);
  }

  .card-consume-bar {
    display: flex;
    justify-content: flex-start;
    margin: 10px 0 4px;
  }

  .card-consume-btn {
    padding: 5px 12px;
    font-size: 13px;
    border-radius: 6px;
    border: 1px solid var(--gold);
    background: rgba(209, 176, 102, 0.16);
    color: var(--text);
    cursor: pointer;
  }

  .card-consume-btn:hover {
    background: rgba(209, 176, 102, 0.28);
  }

  .card-manual-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 8px 0 4px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
  }

  .card-manual-label {
    font-size: 11.5px;
    color: var(--text-dim);
    margin-right: 2px;
  }

  .card-manual-btn {
    padding: 3px 8px;
    font-size: 12px;
    border-radius: 5px;
    border: 1px solid var(--gold-dim);
    background: transparent;
    color: var(--text);
    cursor: pointer;
  }

  .card-manual-btn:hover {
    border-color: var(--gold);
    background: rgba(209, 176, 102, 0.16);
  }

  .original {
    color: var(--text-faint);
    font-size: 13px;
    margin-top: 2px;
  }

  .subtitle {
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-size: 16px;
    text-align: right;
    white-space: nowrap;
    margin-left: auto;
  }

  .traits {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 10px 0 4px;
  }

  .trait {
    font-size: 11.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--gold-dim);
    background: var(--chip);
    color: var(--text);
    cursor: help;
  }

  .trait.size {
    background: #2c4a3a;
  }

  .trait.rarity-uncommon {
    background: #8a4b12;
  }

  .trait.rarity-rare {
    background: #1b3f8a;
  }

  .trait.rarity-unique {
    background: #5b1f7a;
  }

  h3 {
    font-size: 16px;
    margin: 16px 0 6px;
    padding-bottom: 3px;
    border-bottom: 1px solid var(--line-strong);
  }

  .facts {
    margin: 10px 0 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .facts div {
    display: block;
  }

  .facts dt {
    display: inline;
    font-weight: 600;
    color: var(--gold-bright);
  }

  .facts dt::after {
    content: ' ';
  }

  .facts dd {
    display: inline;
    margin: 0;
  }

  .entries {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
  }

  .entry-name {
    font-weight: 600;
    color: var(--gold-bright);
  }

  .entry-traits {
    color: var(--text-dim);
  }

  .aff-apply-btn {
    margin-left: 6px;
    padding: 1px 7px;
    font-size: 12px;
    line-height: 1.3;
    border: 1px solid #8a4343;
    border-radius: 10px;
    background: rgba(138, 67, 67, 0.22);
    color: #f3b5b5;
    cursor: pointer;
    vertical-align: baseline;
  }

  .aff-apply-btn:hover {
    border-color: #c96a6a;
    background: rgba(168, 74, 74, 0.35);
  }

  .entry-text {
    margin-top: 2px;
    padding-left: 12px;
    border-left: 2px solid var(--line);
  }

  .glyph {
    font-family: 'Pathfinder2eActions', sans-serif;
    font-size: 1.2em;
    color: var(--gold-bright);
    margin-right: 2px;
  }

  .text {
    margin-top: 12px;
  }

  .heighten {
    margin-top: 14px;
    padding: 8px 10px 10px;
    border: 1px solid #4f6fa8;
    border-left-width: 4px;
    border-radius: 6px;
    background: rgba(60, 96, 160, 0.14);
  }

  .heighten.applied {
    border-color: #5d9b6a;
    background: rgba(70, 140, 90, 0.14);
  }

  .heighten-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }

  .heighten-title {
    font-family: var(--font-head);
    font-size: 16px;
    color: #9fbaf0;
  }

  .heighten.applied .heighten-title {
    color: #a6dcb2;
  }

  .heighten-mark {
    font-size: 12px;
    border-radius: 10px;
    padding: 0 8px;
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }

  .heighten-mark.on {
    border-color: #5d9b6a;
    color: #a6dcb2;
  }

  .heighten-summary {
    margin-bottom: 6px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .heighten-summary.dim {
    font-weight: normal;
    color: var(--text-dim);
  }

  .heighten-row {
    margin-top: 3px;
    overflow-wrap: anywhere;
  }

  .heighten-row b {
    margin-right: 4px;
    color: #9fbaf0;
  }

  .heighten-row.active b {
    color: #a6dcb2;
  }

  .heighten-row.muted {
    opacity: 0.55;
  }

  .page {
    border-bottom: 1px solid var(--line);
  }

  .page .text {
    margin: 4px 0 14px;
  }

  .page-title {
    display: block;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: 0;
    padding: 7px 4px;
    font-family: var(--font-head);
    font-size: 16px;
    color: var(--text);
  }

  .page-title:hover:not(:disabled),
  .page-title.open {
    color: var(--gold-bright);
  }

  .arrow {
    display: inline-block;
    width: 18px;
    color: var(--gold);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 18px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    color: var(--text-faint);
    font-size: 13px;
  }

  .tag {
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    padding: 0 8px;
    color: var(--text-dim);
  }
</style>
