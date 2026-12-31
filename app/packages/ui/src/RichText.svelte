<script lang="ts">
  import { renderRich, type RichContext } from './rich-text';

  interface Props {
    html: string;
    context: RichContext;
    /** В строку (значение в «подпись: значение») или блоком (описание). */
    inline?: boolean;
    /** Нажали на ссылку в тексте: приходит ссылка так, как она записана в тексте. */
    onlink?: (uuid: string) => void;
  }

  let { html, context, inline = false, onlink }: Props = $props();
  let host = $state<HTMLElement | null>(null);

  $effect(() => {
    host?.replaceChildren(renderRich(html, context));
  });

  function open(event: Event): void {
    const target = event.target as HTMLElement;
    const persistent = target.closest<HTMLElement>('[data-persistent-formula]');
    if (persistent?.dataset['persistentFormula']) {
      context.actions?.persistent?.(persistent.dataset['persistentFormula'], persistent.dataset['persistentType'] ?? '');
      return;
    }
    const effect = target.closest<HTMLElement>('[data-effect]');
    if (effect?.dataset['effect']) {
      context.actions?.effect?.(effect.dataset['effect'], effect.dataset['name'] ?? '', effect.dataset['kind'] === 'condition' ? 'condition' : 'effect');
      return;
    }
    const damage = target.closest<HTMLElement>('[data-damage-formula]');
    if (damage?.dataset['damageFormula']) {
      const types = (damage.dataset['damageTypes'] ?? '').split(',').filter(Boolean);
      context.actions?.damage?.({ formula: damage.dataset['damageFormula'], types, label: damage.dataset['damageLabel'] ?? damage.dataset['damageFormula'] });
      return;
    }
    const plain = target.closest<HTMLElement>('[data-plain-roll-formula]');
    if (plain?.dataset['plainRollFormula']) {
      context.actions?.plainRoll?.({
        formula: plain.dataset['plainRollFormula'],
        label: plain.dataset['plainRollLabel'] ?? plain.dataset['plainRollFormula'],
      });
      return;
    }
    const tmpl = target.closest<HTMLElement>('[data-template-shape]');
    if (tmpl?.dataset['templateShape']) {
      const dist = Number(tmpl.dataset['templateDistance']);
      const width = Number(tmpl.dataset['templateWidth']);
      context.actions?.template?.({
        shape: tmpl.dataset['templateShape'],
        distance: Number.isFinite(dist) && dist > 0 ? dist : null,
        width: Number.isFinite(width) && width > 0 ? width : null,
        label: tmpl.dataset['templateLabel'] ?? tmpl.textContent ?? '',
      });
      return;
    }
    const act = target.closest<HTMLElement>('[data-basic-action]');
    if (act?.dataset['basicAction']) {
      const dcNum = Number(act.dataset['actionDc']);
      context.actions?.basicAction?.({
        action: act.dataset['basicAction'],
        variant: act.dataset['actionVariant'] || null,
        dc: act.dataset['actionDc'] && Number.isFinite(dcNum) && dcNum > 0 ? dcNum : null,
        statistic: act.dataset['actionStat'] || null,
        label: act.dataset['actionLabel'] ?? act.textContent ?? '',
      });
      return;
    }
    const counteract = target.closest<HTMLElement>('[data-counteract-label]');
    if (counteract?.dataset['counteractLabel']) {
      const rawMod = counteract.dataset['counteractMod'] ?? '';
      context.actions?.counteract?.({
        statistic: counteract.dataset['counteractStat'] || null,
        fixedMod: rawMod !== '' && Number.isFinite(Number(rawMod)) ? Number(rawMod) : null,
        rankSpec: counteract.dataset['counteractRank'] || null,
        label: counteract.dataset['counteractLabel'],
      });
      return;
    }
    const check = target.closest<HTMLElement>('[data-check]');
    if (check?.dataset['check']) {
      const dc = Number(check.dataset['dc']);
      const defense = check.dataset['defense'] || null;
      context.actions?.check?.({
        check: check.dataset['check'],
        dc: check.dataset['dc'] && Number.isFinite(dc) ? dc : null,
        basic: check.dataset['basic'] === '1',
        ...(defense ? { defense } : {}),
        label: check.dataset['label'] ?? '',
      });
      return;
    }
    const link = target.closest<HTMLElement>('[data-uuid]');
    const uuid = link?.dataset['uuid'];
    if (uuid) onlink?.(uuid);
  }

  function key(event: KeyboardEvent): void {
    if (event.key === 'Enter') open(event);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svelte:element this={inline ? 'span' : 'div'} bind:this={host} class="rich" class:inline onclick={open} onkeydown={key}></svelte:element>

<style>
  .rich :global(.inline-check.active),
  .rich :global(.inline-damage.active),
  .rich :global(.inline-template.active),
  .rich :global(.inline-roll.active) {
    cursor: pointer;
    border-bottom: 1px dashed var(--gold);
  }

  .rich :global(.inline-check.active:hover),
  .rich :global(.inline-damage.active:hover),
  .rich :global(.inline-template.active:hover),
  .rich :global(.inline-roll.active:hover) {
    color: var(--gold-bright);
  }

  .rich :global(.inline-damage.heal) {
    color: var(--green-bright, #41c479);
  }

  .rich :global(.apply-effect) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 4px;
    padding: 0 5px;
    font-size: 13px;
    line-height: 1.25;
    border: 1px solid var(--green-bright, #2fa866);
    border-radius: 10px;
    color: var(--green-bright, #2fa866);
    cursor: pointer;
    white-space: nowrap;
    vertical-align: baseline;
  }

  .rich :global(.apply-effect:hover) {
    background: var(--bg-raised);
  }

  .rich :global(p) {
    margin: 0 0 8px;
  }

  .rich :global(p:last-child) {
    margin-bottom: 0;
  }

  .rich :global(hr) {
    border: none;
    border-top: 1px solid var(--line-strong);
    margin: 10px 0;
  }

  .rich :global(h1),
  .rich :global(h2),
  .rich :global(h3),
  .rich :global(h4) {
    font-size: 16px;
    margin: 12px 0 6px;
  }

  .rich :global(ul),
  .rich :global(ol) {
    margin: 0 0 8px;
    padding-left: 22px;
  }

  .rich :global(table) {
    border-collapse: collapse;
    margin: 0 0 8px;
    width: 100%;
    font-size: 14px;
  }

  .rich :global(td),
  .rich :global(th) {
    border: 1px solid var(--line);
    padding: 3px 6px;
    text-align: left;
    vertical-align: top;
  }

  .rich :global(th) {
    color: var(--gold-bright);
    font-weight: 600;
  }

  .rich :global(details) {
    margin: 0 0 8px;
  }

  .rich :global(summary) {
    cursor: pointer;
    color: var(--text-dim);
  }

  .rich :global(.doc-link) {
    color: var(--gold-bright);
    text-decoration: underline dotted;
    text-underline-offset: 3px;
    cursor: pointer;
  }

  .rich :global(.doc-link:hover),
  .rich :global(.doc-link:focus-visible) {
    text-decoration-style: solid;
    outline: none;
  }

  .rich :global(.doc-link.missing) {
    color: var(--text-dim);
    text-decoration: none;
    cursor: default;
  }

  .rich :global(.inline-check),
  .rich :global(.inline-damage),
  .rich :global(.inline-template),
  .rich :global(.inline-roll) {
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0 4px;
    /* Длинная подпись переносится, а не уходит за край экрана телефона. */
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }

  .rich :global(.inline-damage) {
    color: #e9a79f;
  }

  .rich :global(.inline-label) {
    font-size: 0.85em;
    color: var(--text-dim);
    overflow-wrap: anywhere;
  }

  .rich :global(.inline-trait) {
    font-variant: small-caps;
    color: var(--gold);
    cursor: help;
  }

  .rich :global(.action-glyph),
  .rich :global(.pf2-icon) {
    font-family: 'Pathfinder2eActions', sans-serif;
    font-size: 1.15em;
    color: var(--gold-bright);
  }

  .rich :global(.secret) {
    display: block;
    border-left: 3px solid var(--warn);
    padding-left: 8px;
    color: var(--text-dim);
  }
</style>
