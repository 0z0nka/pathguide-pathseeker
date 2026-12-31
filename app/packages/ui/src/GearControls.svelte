<script lang="ts">
  import type { EngineCommand, ItemRowView } from '@lodge/core';
  let { item, disabled, run }: { item:ItemRowView; disabled:boolean; run:(cmd:EngineCommand)=>void }=$props();
  type Option=NonNullable<ItemRowView['gear']>['options'][number];
  let selected=$state<Option['op'] | null>(null);
  let current=$derived(item.gear?.options.find(o=>o.op===selected));
  let hostId=$state('');
  let quick=$state(false);
  let choice=$derived(current?.choices?.find(o=>o.id===hostId));
  function submit(o:Option){
    run({type:'gear',itemId:item.id,op:o.op,hostId:choice?.id,quick:Boolean(o.quick && quick),replace:Boolean(choice?.warning)});
    selected=null;hostId='';quick=false;
  }
</script>

{#if item.gear?.badges.length}
  <small>{item.gear.badges.join(' · ')}</small>
{/if}
{#each item.gear?.options ?? [] as opt}
  <button type="button" {disabled} onclick={()=>{
    hostId='';quick=false;
    if(opt.choices) selected=selected===opt.op?null:opt.op;
    else submit(opt);
  }}>{opt.label}</button>
{/each}
{#if current?.choices}
  <div class="picker">
    {#if current.choices.length}
      <select aria-label={current.label} bind:value={hostId}>
        <option value="">{current.op === 'bane' ? 'Выберите вид существ' : 'Выберите предмет'}</option>
        {#each current.choices as c}<option value={c.id}>{c.label}</option>{/each}
      </select>
      {#if current.quick}<label><input type="checkbox" bind:checked={quick}/> Быстрая алхимия · 10 мин</label>{/if}
      {#if choice?.warning}<strong>{choice.warning}</strong>{/if}
      <button type="button" disabled={disabled || !choice} onclick={()=>current && submit(current)}>{choice?.warning?'Всё равно продолжить':'Подтвердить'}</button>
    {:else}<span>Нет подходящей вещи</span>{/if}
    <button type="button" onclick={()=>selected=null}>Отмена</button>
  </div>
{/if}
<style>
  button,select{max-width:100%;min-height:32px;font-size:inherit;color:inherit;background:var(--bg-panel);border:1px solid var(--line);border-radius:6px;padding:4px 8px;cursor:pointer}
  button:disabled{opacity:.55}
  small,.picker{min-width:0;max-width:100%;overflow-wrap:anywhere}
  .picker{display:flex;flex-flow:row wrap;gap:6px;align-items:center;flex-basis:100%}
  strong,small{color:var(--gold,currentColor)}
</style>
