import type { ParsedAffliction } from '@lodge/data';
import { weaponUsesAmmo, ammoItemMatchesWeapon, isAlchemicalBomb, isSpecialAmmo, selectedAmmoItem } from './ammo.ts';
import { combatCard } from './combat-cards.ts';
import { baneChoice, baneChoices, banePredicate } from './bane.ts';

type Item = any;
type Actor = any;
const flags = (item: Item) => item?.flags?.lodge ?? {};
const category = (item: Item) => item?.system?.category;
const traits = (item: Item): string[] => item?.system?.traits?.value ?? [];
const gear = (actor: Actor): Item[] => actor?.inventory?.contents ?? [];
const named = (item: Item) => item.isIdentified === false ? 'Неопознанный предмет' : String(item.name);
export type GearOp = 'affix' | 'detach' | 'coat' | 'inject' | 'load' | 'unload' | 'collect' | 'merge' | 'prime' | 'bane';
export type GearCommand = {
  type: 'gear';
  op: GearOp;
  itemId: string;
  hostId?: string;
  quick?: boolean;
  replace?: boolean;
}
export interface GearOption {
  label: string;
  op: GearOp;
  choices?: { id: string; label: string; warning?: string }[];
  quick?: boolean;
}
export interface GearRow { options: GearOption[]; badges: string[] }
export interface Dose {
  name:string; slug:string; affliction?:ParsedAffliction; until:number; id:string;
}
const coatings: Record<string, { kinds:string[]; seconds:number; rune?:string; potency?:number }> = {
  'oil-of-revelation': { kinds:['weapon'], seconds:3600 },
  'ghost-oil': { kinds:['weapon'], seconds:60, rune:'ghostTouch' },
  'oil-of-keen-edges': { kinds:['weapon'], seconds:60, rune:'keen' },
  'oil-of-swiftness': { kinds:['weapon'], seconds:60, rune:'speed' },
  'wounding-oil': { kinds:['weapon'], seconds:60, rune:'wounding' },
  'oil-of-potency': { kinds:['weapon','armor'], seconds:60, potency:1 },
  'oil-of-potency-greater': { kinds:['weapon','armor'], seconds:60, potency:2 },
  'oil-of-potency-major': { kinds:['weapon','armor'], seconds:60, potency:3 },
  'silver-salve': { kinds:['weapon','ammo'], seconds:3600 },
  'merciful-balm': { kinds:['weapon'], seconds:3600 },
  'bane-oil': { kinds:['weapon'], seconds:60 },
  'burial-oil': { kinds:['weapon'], seconds:60, rune:'disrupting' },
  'oil-of-weightlessness': { kinds:['weapon','armor','shield','equipment'], seconds:3600 },
  'oil-of-weightlessness-greater': { kinds:['weapon','armor','shield','equipment'], seconds:28800 },
};
/** Учитываем только надетые и действующие доспехи. */
export function armorProperty(actor:Actor,...keys:string[]): string|undefined {
  const armor=actor?.itemTypes?.armor?.find((i:Item)=>i.isEquipped && i.isInvested!==false);
  return keys.find(k=>armor?.system.runes?.property?.includes(k));
}
export function hasWeaponRune(weapon:Item, key:string): boolean {
  return Boolean(weapon?.system?.runes?.property?.includes(key));
}
export function moonweaveHealing(actor:Actor):number {
  const key=armorProperty(actor,'majorMoonweave','greaterMoonweave','moonweave');
  return key==='majorMoonweave'?10:key==='greaterMoonweave'?5:key?2:0;
}
export function gearRecoveryDC(actor:Actor,persistent:Item):number {
  const dc=Number(persistent.dc)||15;
  if(!['bleed','acid','fire'].includes(persistent.damageType) || dc!==15)return dc;
  const armor=actor.itemTypes.armor.find((i:Item)=>i.isEquipped && i.isInvested!==false);
  const values:Record<string,number>=persistent.damageType==='bleed'?
    {stanching:12,greaterStanching:10,majorStanching:8,trueStanching:5}:
    {quenching:12,greaterQuenching:10,majorQuenching:8,trueQuenching:5};
  return Math.min(dc,...(armor?.system.runes?.property??[]).map((key:string)=>values[key]??dc));
}
export function preparationOnly(item: Item): boolean {
  return Boolean(coatings[item?.slug] || combatCard(item)?.delivery === 'injury' || item?.slug === 'injection-reservoir');
}
export function attachable(item: Item): boolean {
  return ['fulu','talisman'].includes(category(item)) || item?.slug==='injection-reservoir';
}
function attachmentTypes(item: Item): string[] {
  const usage=String(item.system?.usage?.value ?? item._source?.system?.usage?.value ?? '');
  const kinds:string[]=[];
  if (/armor|unarmored/.test(usage)) kinds.push('armor');
  if (usage.includes('shield')) kinds.push('shield');
  if (/weapon|firearm|crossbow|staff/.test(usage) || item.slug==='injection-reservoir') kinds.push('weapon');
  if (/headgear|clothing/.test(usage)) kinds.push('equipment');
  return kinds;
}
export function requiresHost(item: Item): boolean { return attachable(item) && attachmentTypes(item).length>0; }
function fits(item: Item, host: Item): boolean {
  const kinds=attachmentTypes(item);
  if (!(kinds.length?kinds:['armor','weapon','shield']).includes(host.type)) return false;
  const usage=String(item.system?.usage?.value ?? item._source?.system?.usage?.value ?? '');
  if (usage.includes('unarmored-defense-item')) return category(host) === 'unarmored';
  if (item.slug==='injection-reservoir')return !host.system.range && host.system.damage?.damageType==='piercing' && !traits(host).includes('injection');
  if (usage.includes('staff')) return traits(host).includes('staff');
  if (usage.includes('firearm') && !(host.system.group==='firearm' || (usage.includes('crossbow') && host.system.group==='crossbow'))) return false;
  if (usage.includes('two-handed') && host.system.usage?.hands!==2) return false;
  if (usage.includes('one-handed') && host.system.usage?.hands!==1) return false;
  if (usage.includes('ranged-weapon') && !host.system.range) return false;
  if (usage.includes('melee-weapon') && host.system.range) return false;
  if (usage.includes('thrown-weapon') && !traits(host).some(t=>t.startsWith('thrown'))) return false;
  if (usage.includes('slashing-weapon') && host.system.damage?.damageType!=='slashing') return false;
  return true;
}
function hasReservoir(host: Item, all: Item[]) {
  return traits(host).includes('injection') || all.some(i=>i.slug==='injection-reservoir' && flags(i).gearHost===host.id);
}
function bombType(item: Item): string | null {
  const type=item.system.damage?.damageType;
  return isAlchemicalBomb(item) && item.slug?.endsWith('-lesser') && ['acid','cold','electricity','fire','sonic','force','vitality','void'].includes(type) ? type : null;
}
function magazines(item: Item, all: Item[]): Item[] {
  const max=Number(item.system?.uses?.max);
  if (item.type!=='ammo' || !(max>1) || !item.slug) return [];
  return all.filter(i=>i.type==='ammo' && i.slug===item.slug && i.name===item.name && i.system?.uses?.max===max &&
    i.system.containerId===item.system.containerId && i.isIdentified!==false && !flags(i).coat && !flags(i).primed &&
    (flags(i).emptyMagazine || i.system.uses.value<max));
}
export function gearBadges(item:Item,all:Item[]):string[] {
  const f=flags(item);
  const a:string[]=[];
  if(f.fallen) a.push('Упало');
  if(f.coat) a.push(f.coat.name);
  if(f.inject) a.push('Инъекция · '+f.inject.name);
  if(f.bomb) a.push(f.bomb.name+' · '+f.bomb.left+'/3');
  if(f.primed) a.push('Готово к выстрелу');
  if (item.isIdentified !== false && baneChoices(item).length) a.push('Погибель · ' + (baneChoice(item)?.label ?? 'выберите вид'));
  for(const other of all) if(flags(other).gearHost===item?.id && item?.id) a.push(named(other));
  return a;
}
export function strikeBadges(item:Item, actor:Actor):string[] {
  const live=actor.items?.get(item?.id);
  if(!live) return [];
  const all=gear(actor), ammo=live.type==='weapon' && selectedAmmoItem(actor,live);
  const labels=gearBadges(live,all);
  if(ammo) labels.push(...gearBadges(ammo,all));
  for (const key of live.system?.runes?.property ?? []) {
    const rune=combatCard(key);
    if(rune?.critical) labels.push('Крит · '+rune.name);
  }
  if(live.system?.runes?.property?.includes('speed')||flags(live).coat?.rune==='speed')labels.push('Ускорение · только Удар этим оружием');
  return labels;
}
export function gearRow(item:Item,all:Item[]):GearRow {
  const options:GearOption[]=[], f=flags(item);
  const badges=gearBadges(item,all);
  if(item.isIdentified===false) return {options,badges:[]};
  const kinds = baneChoices(item);
  if (kinds.length && !f.primed) options.push({ op: 'bane', label: 'Погибель · вид существ…', choices: kinds });
  const hosts=all.filter(h=>h.id!==item.id && h.quantity>0 && h.isIdentified!==false && (!isAlchemicalBomb(h)||item.slug==='alchemical-crossbow') && !flags(h).gearHost);
  function choose(op:GearOp,label:string,valid:(h:Item)=>boolean,quick=false){
    const choices=hosts.filter(valid).map(h=>{
      const attached=all.filter(i=>flags(i).gearHost===h.id && i.slug!=='injection-reservoir');
      const occupied=op==='affix' && item.slug!=='injection-reservoir' && attached.length>0;
      const prev=op==='coat'?flags(h).coat:op==='inject'?flags(h).inject:null;
      const unconventional=op==='affix' && !requiresHost(item);
      const warning=unconventional?'По описанию у предмета другое применение. Всё равно прикрепить к вещи?':prev?'Заменить «'+prev.name+'»?':occupied?'Место занято. Есть исключение из ограничения на один талисман?':undefined;
      const notes=gearBadges(h,all);
      return {id:String(h.id),label:[named(h),...notes].join(' · '),warning};
    });
    options.push({op,label,choices,quick});
  }
  if(attachable(item)) {
    if(f.gearHost) options.push({op:'detach',label:'Открепить'});
    else choose('affix','Прикрепить…',h=>fits(item,h) && !(item.slug==='injection-reservoir' && hasReservoir(h,all)));
  }
  if(combatCard(item)?.delivery==='injury') {
    choose('coat','Нанести на…',h=>['weapon','ammo'].includes(h.type),true);
    if(hosts.some(h=>hasReservoir(h,all))) choose('inject','Заправить резервуар…',h=>h.type==='weapon' && hasReservoir(h,all),true);
  }
  if (coatings[item.slug]) choose('coat','Нанести на…',h=>coatings[item.slug]!.kinds.includes(h.type) &&
    !(item.slug==='ghost-oil' && h.system.range) &&
    !(item.slug==='silver-salve' && h.type==='weapon' && h.system.range && !h.isThrown) &&
    !(item.slug?.startsWith('oil-of-weightlessness') && Number(h._source?.system?.bulk?.value??0)>(item.slug.endsWith('-greater')?2:1)) &&
    !(item.slug==='oil-of-keen-edges' && (h.system.range || !['piercing','slashing'].includes(h.system.damage?.damageType))));
  if (item.slug==='alchemical-crossbow') {
    if(f.bomb) options.push({op:'unload',label:f.bomb.left===3?'Разрядить и вернуть':'Снять остаток заряда'});
    else choose('load','Зарядить…',h=>Boolean(bombType(h)));
  }
  if(f.fallen) options.push({op:'collect',label:'Подобрать'});
  if(magazines(item,all).length>1 && magazines(item,all).some(i=>i.id===item.id)) options.push({op:'merge',label:'Объединить магазины'});
  return {options,badges};
}
async function spend(item:Item) {
  if(!(item.quantity>0)) throw new Error('В стопке ничего не осталось');
  if(item.quantity>1) await item.update({'system.quantity':item.quantity-1});
  else await item.delete();
}
async function clearCoat(host:Item){
  const coat=flags(host).coat;
  if(!coat) return;
  const update:Record<string,unknown>={'flags.lodge.-=coat':null};
  // Не затираем изменения, сделанные после нанесения.
  for(const {path,value,applied} of coat.changes??[]){
    const current=path.split('.').reduce((obj:Item,k:string)=>obj?.[k],host._source);
    if(JSON.stringify(current)===JSON.stringify(applied)) update[path]=value;
    else if(path==='system.runes.property' && coat.rune && !Array.isArray(value)) continue;
    else if(path==='system.runes.property' && coat.rune && !(value as string[]).includes(coat.rune)) update[path]=current.filter((k:string)=>k!==coat.rune);
  }
  const linked=host.actor?.itemTypes?.effect?.filter((e:Item)=>flags(e).coatingId===coat.id)??[];
  if(linked.length)await host.actor.deleteEmbeddedDocuments('Item',linked.map((e:Item)=>e.id));
  await host.update(update);
}
function oilChange(host:Item,slug:string) {
  const spec=coatings[slug]!;
  const after:Record<string,unknown>={}, before:Record<string,unknown>={};
  // Временная руна меняет только удары. Она не занимает ячейку постоянной руны.
  if(spec.potency){
    for(const k of ['potency',host.type==='armor'?'resilient':'striking'])
      after['system.runes.'+k]=Math.max(host._source.system.runes?.[k]??0,spec.potency);
  }
  if(slug==='silver-salve') after['system.material']={type:'silver',grade:'standard'};
  if(slug==='merciful-balm') after['system.traits.value']=[...new Set([...host._source.system.traits.value,'nonlethal'])];
  if(slug.startsWith('oil-of-weightlessness')) after['system.bulk.value']=0;
  for(const k of Object.keys(after))before[k]=structuredClone(k.split('.').reduce((o,k)=>o?.[k],host._source)??null);
  return {before,after,rune:spec.rune};
}
export async function gearCommand(actor:Actor,cmd:GearCommand,now:number):Promise<string> {
  const item=actor.items.get(cmd.itemId), all=gear(actor);
  if(!item || !(item.quantity>0) || item.isIdentified===false) throw new Error('Предмет недоступен');
  const f=flags(item), name=named(item);
  if(cmd.op==='prime'){
    if (baneChoices(item).length && !baneChoice(item)) throw Error('Сначала выберите вид существ в снаряжении');
    if(item.type!=='ammo'||!(isSpecialAmmo(item)||combatCard(item)?.activate)) throw new Error('Нужен особый боеприпас');
    const weapons=all.filter(i=>i.type==='weapon' && weaponUsesAmmo(i) && ammoItemMatchesWeapon(item,i));
    const weapon=weapons.find(w=>flags(w).selectedAmmoId===item.id) ?? weapons.find(w=>w.isEquipped) ?? weapons[0];
    if(!weapon)throw new Error('Нет подходящего оружия');
    await weapon.update({'flags.lodge.selectedAmmoId':item.id});
    await item.update({'flags.lodge.primed':true});
    return name+' · следующий выстрел из «'+weapon.name+'»';
  }
  const option=gearRow(item,all).options.find(o=>o.op===cmd.op);
  if(!option)throw new Error('Эта подготовка недоступна');
  const choice=option.choices?.find(c=>c.id===cmd.hostId);
  if (cmd.op === 'bane') {
    if (!choice) throw Error('Выберите допустимый вид существ');
    await item.update({ 'flags.lodge.bane': choice.id });
    return name + ' · Погибель · ' + choice.label;
  }
  if(option.choices && !choice) throw new Error('Выберите подходящую вещь');
  if(choice?.warning && !cmd.replace)throw new Error(choice.warning);
  const host=choice && actor.items.get(choice.id);
  switch(cmd.op) {
    case 'detach':
      if(item.slug==='injection-reservoir' && flags(actor.items.get(f.gearHost)).inject)throw new Error('Сначала выпустите яд');
      await item.update({'flags.lodge.-=gearHost':null}); break;
    case 'affix': {
      const patch={'flags.lodge.gearHost':host.id,'system.containerId':null,'system.equipped.carryType':'worn','system.equipped.handsHeld':0};
      if(item.quantity>1){
        const src=item.toObject(); delete src._id;
        src.system.quantity=1; src.system.containerId=null; src.system.equipped={carryType:'worn',handsHeld:0};
        src.flags.lodge={...src.flags.lodge,gearHost:host.id};
        await actor.createEmbeddedDocuments('Item',[src]); await spend(item);
      }else await item.update(patch);
      break;
    }
    case 'coat': case 'inject': {
      if(cmd.op==='coat')await clearCoat(host);
      if(host.type==='ammo'){
        const limit=item.slug==='silver-salve'?10:1;
        if(host.quantity>limit){
          const spare=host.toObject();delete spare._id;
          spare.system.quantity=host.quantity-limit;
          if(spare.flags?.lodge)delete spare.flags.lodge.primed;
          await host.update({'system.quantity':limit});
          await actor.createEmbeddedDocuments('Item',[spare]);
        }
      }
      const oil=coatings[item.slug], change=oil?oilChange(host,item.slug):null;
      const until=oil?now+oil.seconds:cmd.quick||traits(item).includes('infused')?now+600:now+86400;
      const changes=change?Object.entries(change.before).map(([path,value])=>({path,value,applied:change.after[path]})):[];
      const baneId = item.slug === 'bane-oil' ? f.bane : undefined;
      if (item.slug === 'bane-oil' && !baneId) throw Error('Сначала выберите вид существ для масла погибели');
      const dose={id:crypto.randomUUID(),name,slug:item.slug,until,affliction:combatCard(item)?.affliction,changes,rune:change?.rune,...(baneId?{bane:baneId}:{})};
      await host.update({...change?.after,['flags.lodge.'+cmd.op]:dose});
      if(oil?.rune)await actor.createEmbeddedDocuments('Item',[{
        type:'effect',name:name+' · '+host.name,img:item.img,flags:{lodge:{coatingId:dose.id}},
        system:{slug:'lodge-coat-'+dose.id,level:{value:item.level},duration:{unit:'minutes',value:oil.seconds/60,expiry:'turn-start',sustained:false},
          rules:[{key:'AdjustStrike',definition:['item:id:'+host.id],mode:'add',property:'property-runes',value:oil.rune==='ghostTouch'?'ghost-touch':oil.rune}]},
      }]);
      await spend(item); break;
    }
    case 'load': {
      const src=host.toObject();src.system.quantity=1;
      await item.update({'flags.lodge.bomb':{left:3,name:named(host),type:bombType(host),src}});
      await spend(host);break;
    }
    case 'unload': {
      const b=f.bomb;
      if(b.left===3){
        const original=actor.items.get(b.src._id);
        if(original?.slug===b.src.system.slug)await original.update({'system.quantity':original.quantity+1});
        else await actor.createEmbeddedDocuments('Item',[structuredClone(b.src)],{keepId:!original});
      }
      await item.update({'flags.lodge.-=bomb':null}); break;
    }
    case 'collect':
      await item.update({'flags.lodge.-=fallen':null,'system.equipped.carryType':'held','system.equipped.handsHeld':f.fallen.hands});break;
    case 'merge': {
      const mags=magazines(item,all), max=item.system.uses.max;
      const n=mags.reduce((total,m)=>total+(m.quantity-1)*max+(flags(m).emptyMagazine?0:m.system.uses.value),0);
      if(!n)throw new Error('Все магазины пусты');
      const full=Math.floor(n/max),left=n%max, keep=[item,...mags.filter(m=>m.id!==item.id)];
      const update=(m:Item,qty:number,value:number)=>({_id:m.id,'system.quantity':qty,'system.uses.value':value,'flags.lodge.-=emptyMagazine':null,'system.uses.autoDestroy':true});
      const updates=[update(item,full||1,full?max:left)];
      if(full && left)updates.push(update(keep[1],1,left));
      await actor.updateEmbeddedDocuments('Item',updates);
      const ids=keep.slice(updates.length).map(m=>m.id);
      for(const w of all)if(ids.includes(flags(w).selectedAmmoId))await w.update({'flags.lodge.selectedAmmoId':item.id});
      if(ids.length)await actor.deleteEmbeddedDocuments('Item',ids);
      return name+' · полных '+full+', остаток '+left+' из '+max;
    }
  }
  return [name,option.label,host?.name].filter(Boolean).join(' · ');
}

export async function expireGear(actor:Actor,now:number,rest=false){
  const lines:string[]=[];
  for(const item of gear(actor)){
    const f=flags(item);
    for(const kind of ['coat','inject','bomb']){
      if(!f[kind] || !(f[kind].until<=now || (rest && kind!=='bomb' && f[kind].affliction)))continue;
      lines.push(item.name+' · закончилось действие «'+f[kind].name+'»');
      if(kind==='coat')await clearCoat(item);
      else await item.update({['flags.lodge.-='+kind]:null});
    }
  }
  return lines;
}
export async function spendDose(host:Item,slot:'coat'|'inject',id:string,passed:boolean,now:number){
  const dose=flags(host)[slot];
  if(!dose || dose.id!==id) throw new Error('Этой дозы уже нет на предмете');
  if(slot==='coat' && !coatings[dose.slug] && host.actor?.itemTypes?.feat?.some((feat:Item)=>feat.slug==='sticky-poison')){
    const dc=passed?17:5, die=1+Math.floor(Math.random()*20);
    const kept=die>=dc;
    if(kept && passed) await host.update({'flags.lodge.coat.until':Math.min(dose.until,now+6)});
    if(!kept) await clearCoat(host);
    return 'Липкий яд · '+die+' против КС '+dc+(kept?' · сохранён':' · потрачен');
  }
  await host.update({['flags.lodge.-='+slot]:null});
  return dose.name+' · доза потрачена';
}

export interface Shot {
  ammo?:string; dose?:Dose; ammoId?:string; energy?:string;
}
export async function finishShot(actor:Actor,weapon:Item) {
  const effects=actor.itemTypes.effect.filter((e:Item)=>flags(e).shotWeapon===weapon.id);
  if(effects.length)await actor.deleteEmbeddedDocuments('Item',effects.map((e:Item)=>e.id));
  if(flags(weapon).shot)await weapon.update({'flags.lodge.-=shot':null});
}
export async function onStrike(actor:Actor,variant:Item,mode:boolean,outcome:string|null,now:number) {
  const weapon=actor.items.get(variant?.id);
  const notes:string[]=[];
  if(weapon?.type!=='weapon' || isAlchemicalBomb(weapon))return notes;
  await finishShot(actor,weapon);
  const f=flags(weapon),shot:Shot={};
  if(mode && !variant.isMelee && (variant.isThrown || traits(variant).some(t=>t.startsWith('thrown'))) &&
      !variant.system.runes?.property?.includes('returning') && !traits(variant).includes('returning')){
    await weapon.update({'flags.lodge.fallen':{hands:weapon.system.equipped?.handsHeld||1}});
    notes.push('Упало · подберите в снаряжении');
  }
  if(outcome==='criticalFailure' && f.coat && !coatings[f.coat.slug])notes.push(await spendDose(weapon,'coat',f.coat.id,false,now));
  const ammo=mode && weaponUsesAmmo(variant) && selectedAmmoItem(actor,weapon);
  if(ammo) {
    if(flags(ammo).primed || (!combatCard(ammo)?.activate && isSpecialAmmo(ammo)))shot.ammo=ammo.slug;
    if(flags(ammo).coat && !coatings[flags(ammo).coat.slug]){
      shot.dose=flags(ammo).coat;shot.ammoId=ammo.id;
      if(outcome==='criticalFailure'){
        notes.push(await spendDose(ammo,'coat',shot.dose!.id,false,now));delete shot.dose;
      } else if(outcome!=='failure') await ammo.update({'flags.lodge.-=coat':null});
    }
    if(flags(ammo).primed) await ammo.update({'flags.lodge.-=primed':null});
  }
  const b=f.bomb;
  if(b && (b.until==null || b.until>now)) {
    const until=b.until??now+60;
    shot.energy=b.type;
    await weapon.update(b.left===1?{'flags.lodge.-=bomb':null}:{'flags.lodge.bomb.left':b.left-1,'flags.lodge.bomb.until':until});
    notes.push(b.name+' · +1d6 · осталось '+(b.left-1)+'/3');
  }
  if(outcome==='failure'||outcome==='criticalFailure')return notes;
  const rules:Record<string,unknown>[]=[];
  if(shot.energy)rules.push({key:'DamageDice',selector:weapon.id+'-damage',diceNumber:1,dieSize:'d6',damageType:shot.energy});
  const card=shot.ammo?combatCard(shot.ammo):null;
  const bane = shot.ammo && ammo && baneChoice(ammo);
  if (bane && card) {
    const poison = card.damages?.find(d => d.persistent && d.type === 'poison');
    const dice = poison && /^(\d+)(d\d+)$/.exec(poison.formula);
    if (dice) rules.push({
      key: 'DamageDice', selector: weapon.id + '-damage', diceNumber: Number(dice[1]), dieSize: dice[2],
      damageType: 'poison', category: 'persistent', predicate: banePredicate(bane.id),
      label: card.name + ' · ' + bane.label,
    });
    notes.push(card.name + ' · ' + bane.label + ' · при совпадении вида продолжительный урон ядом ' + poison?.formula);
  }
  if(flags(ammo).coat?.slug==='silver-salve')rules.push({key:'AdjustStrike',definition:['item:id:'+weapon.id],mode:'add',property:'materials',value:'silver'});
  const ammoRules=ammo?._source?.system?.rules??[];
  if(card)for(const rule of ammoRules){
    if(['DamageDice','FlatModifier'].includes(rule.key) && rule.selector==='{item|id}-ranged-damage'){
      rules.push({...structuredClone(rule),selector:weapon.id+'-damage'});
    }
  }
  if(card && shot.ammo && !ammoRules.some((r:Item)=>r.key==='DamageDice') && /^(corrosive-ammunition|eroding-bullet|penetrating-ammunition|shatterpoint-ammunition|ooze-ammunition)/.test(shot.ammo)){
    for(const d of card.damages??[]){
      if(shot.ammo==='eroding-bullet' && !d.persistent)continue;
      const dice=/^(\d+)d(\d+)$/.exec(d.formula);
      if(dice)rules.push({key:'DamageDice',selector:weapon.id+'-damage',diceNumber:Number(dice[1]),dieSize:'d'+dice[2],damageType:d.type,...(d.persistent?{category:'persistent'}:{})});
      else if(/^\d+$/.test(d.formula))rules.push({key:'FlatModifier',selector:weapon.id+'-damage',value:Number(d.formula),damageType:d.type});
    }
  }
  if(rules.length)await actor.createEmbeddedDocuments('Item',[{
    name:[shot.energy?b.name:null,card?.name].filter(Boolean).join(' · '),type:'effect',flags:{lodge:{shotWeapon:weapon.id}},
    system:{slug:'lodge-shot-'+weapon.id.toLowerCase(),level:{value:1},duration:{unit:'rounds',value:1,expiry:'turn-end',sustained:false},rules},
  }]);
  if(Object.keys(shot).length)await weapon.update({'flags.lodge.shot':shot});
  return notes;
}
