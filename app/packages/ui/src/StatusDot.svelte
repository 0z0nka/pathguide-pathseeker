<script lang="ts">
  interface Props {
    state: 'ok' | 'wait' | 'off';
    label: string;
  }

  let { state, label }: Props = $props();
</script>

<span class="status {state}">
  <i></i>{label}
</span>

<style>
  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-dim);
  }

  i {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--text-faint);
  }

  .ok i {
    background: var(--good);
  }

  .wait i {
    background: var(--warn);
  }

  .off i {
    background: var(--bad);
  }
</style>
