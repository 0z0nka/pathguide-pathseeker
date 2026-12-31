<script lang="ts" generics="Row">
  import type { Snippet } from 'svelte';

  /**
   * Длинный список: рисует только видимые строки, поэтому 8 тысяч записей листаются так же легко, как 80.
   * Строки подгружаются по мере прокрутки: список сообщает, какой диапазон сейчас нужен.
   */
  interface Props {
    total: number;
    rowHeight?: number;
    /** Строка с этим номером, если уже загружена. */
    rowAt: (index: number) => Row | undefined;
    /** Нужны строки с first по last включительно. */
    onneed?: (first: number, last: number) => void;
    row: Snippet<[Row, number]>;
    /** Меняется, когда список заменён целиком: прокрутка возвращается в начало. */
    resetKey?: unknown;
  }

  let { total, rowHeight = 46, rowAt, onneed, row, resetKey }: Props = $props();

  let viewport = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let height = $state(600);

  const OVERSCAN = 6;
  const first = $derived(Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN));
  const last = $derived(Math.min(total - 1, Math.ceil((scrollTop + height) / rowHeight) + OVERSCAN));
  const indexes = $derived(Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i));

  $effect(() => {
    if (total > 0) onneed?.(first, last);
  });

  $effect(() => {
    void resetKey;
    if (viewport) viewport.scrollTop = 0;
    scrollTop = 0;
  });
</script>

<div class="viewport" bind:this={viewport} bind:clientHeight={height} onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}>
  <div class="spacer" style:height="{total * rowHeight}px">
    {#each indexes as index (index)}
      {@const item = rowAt(index)}
      <div class="slot" style:height="{rowHeight}px" style:transform="translateY({index * rowHeight}px)">
        {#if item !== undefined}
          {@render row(item, index)}
        {:else}
          <div class="pending"></div>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .viewport {
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .spacer {
    position: relative;
  }

  .slot {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
  }

  .pending {
    margin: 10px 12px;
    height: 12px;
    width: 45%;
    border-radius: 6px;
    background: var(--bg-panel);
  }
</style>
