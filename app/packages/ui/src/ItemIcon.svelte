<script lang="ts">
  import KindIcon from './KindIcon.svelte';
  import { iconUrl } from './rich-text';

  interface Props {
    /** Путь иконки из данных. */
    img: string | null;
    kind: string;
    type?: string | null;
    size?: number;
  }

  let { img, kind, type = null, size = 32 }: Props = $props();

  const url = $derived(iconUrl(img));
  /** Адрес иконки, которая не загрузилась: вместо неё показываем значок по виду. */
  let failed = $state<string | null>(null);
</script>

{#if url && failed !== url}
  <img src={url} alt="" width={size} height={size} loading="lazy" onerror={() => (failed = url)} />
{:else}
  <KindIcon {kind} {type} {size} />
{/if}

<style>
  img {
    flex: none;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    object-fit: cover;
  }
</style>
