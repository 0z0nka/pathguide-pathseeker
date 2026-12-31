import type { ParsedAffliction } from '@lodge/data';
import data from './combat-cards.json' with { type: 'json' };

export interface CombatCard {
  kind:string; uuid:string; name:string; level:number; usage?:string; delivery?:string;
  affliction?:ParsedAffliction; rune?:string; activate?:boolean; critical?:boolean; incapacitation?:boolean;
  checks?:{statistic:'fortitude'|'reflex'|'will';dc:number;basic:boolean}[];
  damages?:{formula:string;type:string;persistent:boolean}[];
  effects?:string[]; spells?:string[]; temporary?:number;
}
export const combatCards = data as unknown as Record<string, CombatCard>;
const runes = new Map(Object.values(combatCards).filter(c=>c.rune).map(c=>[c.rune,c]));
export function combatCard(item: any): CombatCard | undefined {
  if(typeof item==='string')return runes.get(item.replace(/^(greater)?(?:[Aa]cid|[Cc]old|[Ee]lectricity)(Absorbing|Resistant)$/,(_,g,t)=>g?'greaterFire'+t:'fire'+t))??combatCards[item];
  return combatCards[item?.slug ?? item?.system?.slug];
}
