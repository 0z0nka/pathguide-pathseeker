import type { AppliedDamage, DamageInstance } from './rolls.ts';
import { applyActivationConditions, type ActivationConditionEffect, type SaveOutcomeKey } from './activations.ts';
import type { TriggeredStrikeEffect } from './npc-save-outcomes.ts';
import { combatCard } from './combat-cards.ts';
import { spendDose, type Shot, type Dose } from './gear.ts';

type Doc=any;
export interface GearHit {
  actorId:string; weaponId:string; critical:boolean; instances:DamageInstance[];
  dose?:string; inject?:string; shot?:Shot; noDamage?:boolean;
}
export interface GearTrigger {
  key:string; weaponId:string; rule:string; optional?:boolean; incapacitationLevel?:number;
  slot?:'coat'|'inject'; dose?:string; arc?:number; criticalHit?:boolean;
  damage?:{formula:string;type:string};
}
const round={unit:'rounds',value:1,expiry:'turn-end',expiryOwner:'origin'} as const;
const minute={unit:'minutes',value:1} as const;
const cond=(slug:string,value?:number,duration?:ActivationConditionEffect['duration'])=>({slug,value,duration});
const has=(actor:Doc,t:string)=>actor.traits?.has?.(t)||actor.system?.traits?.value?.includes?.(t);
const runeSaves: Record<string,['fortitude'|'will'|'reflex',number,number?]>={
  frost:['fortitude',24,34],brilliant:['fortitude',29,41],thundering:['fortitude',24,34],
  anchoring:['will',27,38],astral:['will',26,36],impactful:['fortitude',27,37],
  earthbinding:['reflex',20],giantKilling:['fortitude',34],
};

export async function gearHitEffects(actor:Doc,target:Doc,hit:GearHit,applied:AppliedDamage,now:number) {
  const weapon=actor.items.get(hit.weaponId);
  if(!weapon)return;
  const f=weapon.flags?.lodge??{};
  const notes:string[]=[], triggers:TriggeredStrikeEffect[]=[];
  function trigger(name:string,gear:Omit<GearTrigger,'key'|'weaponId'>,statistic:TriggeredStrikeEffect['statistic'],dc:number,basic=false,dose?:Dose) {
    triggers.push({name,actionId:null,sourceActorId:actor.id,targetId:target.id,statistic,dc,basic,
      triggerKind:dose||!hit.critical?'damage':'critical',npcSave:null,affliction:dose?.affliction??null,
      gear:{...gear,...(combatCard(gear.rule)?.incapacitation?{incapacitationLevel:combatCard(gear.rule)!.level}:{}),key:gear.rule+':'+(gear.dose??weapon.id),weaponId:weapon.id}});
  }
  const direct=hit.instances.filter(i=>!i.persistent && !i.component && i.total>0);
  const wound=direct.some(i=>['slashing','piercing'].includes(i.type) &&
    i.total+applied.adjustments.filter(a=>a.type===i.type||a.type==='physical').reduce((n,a)=>n+Math.min(0,a.adjustment),0)>0);
  const unknown=!direct.length||direct.some(i=>!i.type||i.type==='untyped');
  async function expose(dose:Dose,slot?:'coat'|'inject'){
    const injected=slot==='inject';
    if(!injected && (!wound || applied.applied<=0)){
      if(unknown)notes.push(dose.name+' · уточните тип прямого урона');
      else if(slot)notes.push(await spendDose(weapon,slot,dose.id,false,now));
      return;
    }
    const aff=dose.affliction;
    if(!aff && dose.slug!=='necrobinding-serum')return;
    if(!aff && !has(target,'undead')){
      if(slot==='coat')notes.push(await spendDose(weapon,slot,dose.id,false,now));
      return;
    }
    trigger((injected?'Выпустить · ':'')+dose.name,{rule:dose.slug,dose:dose.id,slot,optional:injected},aff?.save??'will',aff?.dc??19,false,dose);
  }
  if(hit.dose && f.coat?.id===hit.dose && combatCard(f.coat.slug)?.delivery==='injury')await expose(f.coat,'coat');
  if(hit.dose && f.coat?.id===hit.dose && f.coat.slug==='oil-of-revelation' && applied.applied>0){
    const name=f.coat.name;
    await target.createEmbeddedDocuments('Item',[{type:'effect',name,system:{slug:'lodge-oil-of-revelation',
      duration:{unit:'minutes',value:1,expiry:'turn-start',sustained:false},
      rules:[{key:'TokenLight',value:{bright:20,dim:40,color:'#ffefc2',alpha:0.4}}]}}]);
    notes.push(await spendDose(weapon,'coat',hit.dose,true,now),'Светящаяся рана на минуту: яркий свет 20 футов, тусклый ещё на 20 футов.');
  }
  if(hit.shot?.dose)await expose(hit.shot.dose);
  if(hit.inject && f.inject?.id===hit.inject)await expose(f.inject,'inject');
  const ammo=hit.shot?.ammo;
  if(ammo && (applied.applied>0||hit.noDamage)){
    const c=combatCard(ammo),save=c?.checks?.[0],damage=c?.damages?.find(d=>!d.persistent);
    const persistentDmg=c?.damages?.find(d=>d.persistent);
    const permitted=ammo.startsWith('gravebane-ammunition')?has(target,'undead')||target.system?.attributes?.hp?.negativeHealing:
      ammo!=='slumber-arrow'||(!has(target,'undead')&&!has(target,'construct'));
    const extra=hit.critical && (ammo.startsWith('blister-ammunition')||ammo==='blindpepper-bolt'||ammo==='silencing-ammunition')?2:0;
    if(c && save && permitted)trigger(c.name,{rule:ammo,criticalHit:hit.critical,damage:save.basic||['corpsecaller-round','storm-arrow'].includes(ammo)?damage:undefined},save.statistic,save.dc+extra,save.basic);
    else if (c && ammo.startsWith('ooze-ammunition-')) {
      if (persistentDmg) {
        const baseCond = (globalThis as Doc).game?.pf2e?.ConditionManager?.getCondition?.('persistent-damage');
        if (baseCond) {
          const src = baseCond.toObject(); delete src._id;
          src.system = { ...(src.system ?? {}), persistent: { formula: persistentDmg.formula, damageType: persistentDmg.type, dc: 15 } };
          await target.createEmbeddedDocuments('Item', [src]);
        }
      }
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (−10 фт скорости)',
        system: { slug: 'lodge-ooze-ammunition', duration: { unit: 'minutes', value: 1, expiry: 'turn-start', sustained: false },
          rules: [{ key: 'FlatModifier', selector: 'land-speed', type: 'status', value: -10 }] },
      }]);
      notes.push(`${c.name} · продолжительный урон кислотой ${persistentDmg?.formula ?? '1d4'} и −10 фт к скорости`);
    } else if (c && ammo.startsWith('exsanguinating-ammunition')) {
      const val = ammo.endsWith('-major') ? 3 : ammo.endsWith('-greater') ? 2 : 1;
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (слабость к кровотечению ' + val + ')',
        system: { slug: 'lodge-exsanguinating-ammunition', duration: { unit: 'minutes', value: 1, expiry: 'turn-start', sustained: false },
          rules: [{ key: 'Weakness', type: 'bleed', value: val }] },
      }]);
      notes.push(`${c.name} · слабость к кровотечению ${val} на 1 минуту`);
    } else if (c && (ammo === 'glue-bullet' || ammo === 'vine-arrow')) {
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (−10 фт скорости)',
        system: { slug: 'lodge-' + ammo, duration: { unit: 'rounds', value: 1, expiry: 'turn-start', sustained: false },
          rules: [{ key: 'FlatModifier', selector: 'land-speed', type: 'circumstance', value: -10 }] },
      }]);
      if (hit.critical) await target.increaseCondition('immobilized');
      notes.push(`${c.name} · −10 фт к скорости${hit.critical ? ' и Обездвижен' : ''}`);
    } else if (c && ammo === 'runeveil-ammunition') {
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (−2 к атакам и КС заклинаний)',
        system: { slug: 'lodge-runeveil-ammunition', duration: { unit: 'rounds', value: 1, expiry: 'turn-start', sustained: false },
          rules: [{ key: 'FlatModifier', selector: ['spell-attack-roll', 'spell-dc'], type: 'status', value: -2 }] },
      }]);
      notes.push(`${c.name} · −2 статуса к атакам и КС заклинаний`);
    } else if (c && ammo === 'imp-shot') {
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (−2 к атакам и навыкам, Врасплох)',
        system: { slug: 'lodge-imp-shot', duration: { unit: 'rounds', value: 1, expiry: 'turn-start', sustained: false },
          rules: [{ key: 'FlatModifier', selector: ['attack-roll', 'skill-check'], type: 'circumstance', value: -2 },
            { key: 'GrantItem', uuid: 'Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg', inMemoryOnly: true }] },
      }]);
      notes.push(`${c.name} · Врасплох и −2 обстоятельства к атакам и навыкам`);
    } else if (c && (ammo === 'aromatic-ammunition' || ammo === 'shining-ammunition')) {
      const rules = ammo === 'shining-ammunition' ? [{ key: 'TokenLight', value: { bright: 20, dim: 40, color: '#ffcf70', alpha: 0.4 } }] : [];
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name,
        system: { slug: 'lodge-' + ammo, duration: { unit: 'minutes', value: ammo === 'shining-ammunition' ? 10 : 60, expiry: 'turn-start', sustained: false }, rules },
      }]);
      notes.push(ammo === 'shining-ammunition' ? `${c.name} · яркий свет 20 фт, тусклый ещё 20 фт (10 мин)` : `${c.name} · резкий запах на 1 час (+1 к Выживанию при выслеживании)`);
    } else if (c && ammo === 'sanguine-ammunition') {
      await target.createEmbeddedDocuments('Item', [{
        type: 'effect', name: c.name + ' (−2 к остановке кровотечения)',
        system: { slug: 'lodge-sanguine-ammunition', duration: { unit: 'minutes', value: 1, expiry: 'turn-start', sustained: false }, rules: [] },
      }]);
      notes.push(`${c.name} · −2 обстоятельства к проверкам остановки кровотечения`);
    } else if (c && ammo.startsWith('rusting-ammunition-')) {
      const formula = ammo.endsWith('-greater') ? '4d8' : '3d8';
      notes.push(`${c.name} · если цель из металла или в металле: продолжительный силовой урон ${formula}`);
    } else if (c && !ammo.startsWith('bane-ammunition-')) {
      const ammoHints: Record<string, string> = {
        'magekiller-bullet': 'по цели с заклинаниями: дополнительно 2d12 силовым уроном',
        'lightning-rod-shot': '1 электричеством и метка громоотвода для электрических эффектов',
        'bola-shot': 'несмертельный дробящий урон; сравните попадание с КС Рефлекса для Опрокидывания',
        'tripline-arrow': 'при крит. попадании цель падает ничком',
        'battering-ammunition': 'дробящий урон; при попадании можно толкнуть цель на 5 футов',
        'beacon-shot': 'цель светится и оставляет искрящийся след на 10 минут',
        'sighting-shot': 'свет 20/40 фт и наблюдение через выстрел',
        'ranging-shot': 'подсказывает точное расстояние до цели',
        'mindlock-shot': 'ограничивает выбранное действие (Шаг или Удар)',
        'fate-shot': 'влияет на следующий бросок цели (удача/неудача)',
        'spell-echo-shot': 'называет до 4 союзников, передавая заклинание по линии',
        'trustworthy-round': 'не ранит выбранного союзника при дружественном огне',
        'dimension-shot': 'позволяет телепортироваться к месту попадания',
        'wormhole-shot': 'создаёт портал на линии выстрела',
        'scouting-arrow': 'позволяет осматривать местность вокруг точки попадания',
        'climbing-bolt': 'разматывает 50 футов верёвки в точке попадания',
        'grappling-arrow': 'крюк с верёвкой; половина обычного шага дальности',
        'grappling-bolt': 'крюк с верёвкой; половина обычного шага дальности',
        'fishing-lure': 'дальность броска 20 футов; сматывается действием Взаимодействия',
        'lodestone-pellet': 'усиливает стрельбу по металлическим целям',
        'preserving-shot': 'сохраняет тушу добычи свежей',
        'sampling-ammunition': 'берёт образец крови/ткани цели',
      };
      const hint = ammoHints[ammo]
        ?? (ammo.startsWith('spellstrike-ammunition-') ? 'выпускает сотворённое в снаряд заклинание при попадании'
        : ammo.startsWith('weapon-shot-') ? 'магическое свойство оружия на выстрел'
        : ammo.startsWith('conduit-shot-') ? 'проводит заклинания до 4 названных союзников'
        : ammo.startsWith('stepping-stone-shot') ? 'создаёт каменный диск-опору в точке попадания'
        : ammo.startsWith('transposition-ammunition') ? 'меняет вас местами с точкой попадания или союзником'
        : ammo.startsWith('burrowing-bolt') ? 'пробивает твёрдые преграды (сверьте Твёрдость)'
        : ammo.startsWith('big-rock-bullet') ? 'камень увеличивается в полёте (доп. дробящий урон)'
        : ammo.startsWith('golden-cased-bullet') ? 'огибает укрытие (уменьшает/снимает бонус КБ от укрытия)'
        : ammo.startsWith('starshot-arrow') ? 'игнорирует штраф за дальность'
        : ammo.startsWith('disruption-ammunition') ? 'срывает концентрацию/заклинание цели'
        : ammo.startsWith('magnetic-shot') ? 'доп. кости и смертельность по цели в металлическом доспехе'
        : ammo.startsWith('awakened-') ? 'действует как высококачественный драгоценный металл'
        : ammo.startsWith('feather-token-') ? 'превращается в указанный предмет в точке попадания'
        : ammo === 'ghost-ammunition' ? 'призрачное касание: проходит сквозь преграды и бьёт бестелесных'
        : 'сверьте особое условие в карточке боеприпаса');
      notes.push(c.name + ' · ' + hint);
    }
  }
  if(applied.hp.after>0)for(const key of weapon.system.runes?.property??[]){
    if(key==='ashen'||key==='greaterAshen'){
      const card=combatCard(key)!;
      trigger(card.name,{rule:key},'will',key==='ashen'?25:35);
    }
  }
  if(hit.critical && !hit.noDamage && applied.hp.after>0)for(const key of weapon.system.runes?.property??[]){
    const card=combatCard(key);
    if(!card?.critical)continue;
    const greater=key.startsWith('greater');
    const base=key.replace(/^(?:greater|major|true)([A-Z])/,(_:string,s:string)=>s.toLowerCase());
    const level=greater?2:1, effects:ActivationConditionEffect[]=[];
    const save=runeSaves[base];
    if(base==='giantKilling' && !has(target,'giant'))continue;
    if(base==='giantKilling' && !greater)effects.push(cond('enfeebled',1,round));
    else if(save){
      const optional=['astral','impactful','earthbinding'].includes(base);
      trigger(card.name,{rule:key,optional,...(base==='giantKilling'?{damage:{formula:'2d10',type:'mental'}}:{})},save[0],greater && save[2]?save[2]:save[1]);
    } else if(base==='shock'){
      const arc=direct.filter(i=>i.type==='electricity').reduce((sum,i)=>sum+i.total,0);
      if(arc)trigger(card.name+' · '+arc+' электричеством, до двух целей в 10 футах',{rule:key,optional:true,arc},'reflex',0);
    } else if(base==='crushing')effects.push(cond('clumsy',level,round),cond('enfeebled',level,round));
    else if(base==='fearsome')effects.push(cond('frightened',level));
    else if(base==='rooting')effects.push(cond('immobilized',undefined,{unit:'rounds',value:1}),cond('clumsy',1,{unit:'rounds',value:1}));
    else if(base==='nightmare'){
      if(target.getCondition('stupefied'))effects.push(cond('frightened',2));
      effects.push(cond('stupefied',1));
    }else if(base==='flickering')effects.push(cond('dazzled',undefined,{unit:'rounds',value:1}));
    else if(base==='merciful')effects.push(cond('fascinated',undefined,minute));
    else if(base==='bloodthirsty' && target.itemTypes.condition.some((i:Doc)=>i.system.persistent?.damageType==='bleed'))effects.push(cond('drained',1));
    else if(base==='disrupting' && has(target,'undead')){
      effects.push(cond('enfeebled',1,greater?null:round));if(greater)effects.push(cond('stupefied',1));
    }else if(base==='hopeful')notes.push(card.name+' · союзникам в 30 футах с общей частью мировоззрения +1 статуса к атакам до конца вашего следующего хода');
    else if(base==='cunning')notes.push(card.name+' · +2 обстоятельства к проверке знаний об этой цели при активации');
    // У подготовленного удара уже есть признак от руны. Для реакции он нужен на самом оружии.
    else if(base==='hooked' && weapon._source.system.traits.value.includes('trip'))
      notes.push(card.name+' · можно реакцией выполнить Опрокидывание этой цели. Бросьте Атлетику против КС Рефлекса.');
    else if(base==='vorpal')notes.push(card.name+' · при натуральной 20 и рубящем уроне цели с головой доступна реакция, Стойкость КС 37');
    else if(base==='decaying' && target.system?.attributes?.shield?.raised)notes.push(card.name+' · поднятый щит получает тот же продолжительный урон пустотой');
    else if(base==='energyVulnerability')notes.push(card.name+' · слабость '+(greater?10:5)+' к выбранной при создании энергии до конца вашего следующего хода. Не действует при сопротивлении или иммунитете к ней. С другой слабостью к той же энергии не складывается, берите большую.');
    else if(base==='corrosive')notes.push(card.name+' · '+(greater?'6d6':'3d6')+' кислотой по поднятому щиту или доспеху');
    if(effects.length)notes.push(card.name+' · '+(await applyActivationConditions(target,actor,weapon,effects,{nowSeconds:now})).join(', '));
  }
  if(triggers.length)applied.triggeredStrikeEffects=[...(applied.triggeredStrikeEffects??[]),...triggers];
  if(notes.length)applied.autoCriticalNotes=[...(applied.autoCriticalNotes??[]),...notes];
}

export async function spendGearTriggerDose(actor:Doc,gear:GearTrigger,now:number):Promise<string|null>{
  const weapon=actor.items.get(gear.weaponId);
  if(!weapon||!gear.dose||!gear.slot)return null;
  return spendDose(weapon,gear.slot,gear.dose,true,now);
}

export async function resolveGearTrigger(actor:Doc,target:Doc,gear:GearTrigger,outcome:SaveOutcomeKey,now:number){
  const weapon=actor.items.get(gear.weaponId);
  const notes:string[]=[];
  const fail=outcome==='failure'||outcome==='criticalFailure',crit=outcome==='criticalFailure';
  const effects:ActivationConditionEffect[]=[];
  const base=gear.rule.replace(/^greater([A-Z])/,(_,s)=>s.toLowerCase());
  const one={unit:'rounds',value:1} as const;
  if(outcome!=='criticalSuccess'){
    if(base==='terrifying-ammunition'){
      effects.push(cond('frightened',crit?2:1));
      if(fail)notes.push('Испуг не ниже 1, пока цель не потратит действие на успокоение');
    }
    if(base==='rhino-shot' && (fail||gear.criticalHit))effects.push(cond('prone'));
    if(base==='blindpepper-bolt')effects.push(cond('dazzled',undefined,fail?minute:round));
    if(base==='stonethroat-ammunition')notes.push(fail?'На раунд недоступны челюсти и Заглатывание':'На раунд −2 статуса к Атлетике и атакам челюстями');
  }
  if(fail){
    if(base==='blindpepper-bolt' && crit)effects.push(cond('blinded',undefined,round));
    if(base==='daybreak-ammunition')effects.push(cond(crit?'blinded':'dazzled',undefined,one));
    if(base==='freezing-ammunition')effects.push(cond('slowed',1,crit?minute:one));
    if(base==='freeze-ammunition')effects.push(cond('prone'));
    if(base==='corpsecaller-round')effects.push(cond('doomed',crit?2:1));
    if(base==='stonethroat-ammunition' && crit)effects.push(cond('enfeebled',2,one));
    if(base.startsWith('gravebane-ammunition'))effects.push(cond('enfeebled',crit?2:1,{...round,expiry:'turn-start'}));
    if(base.startsWith('rattling-bolt')){
      const duration=gear.criticalHit?minute:one;
      effects.push(cond('deafened',undefined,duration),cond('stupefied',1,duration));
    }
    if(base==='juxtaposition-ammunition'){
      notes.push('Переместите в свободную безопасную клетку в пределах 60 футов и первого шага дистанции');
      if(crit)effects.push(cond('sickened',1));
    }
    if(base==='slumber-arrow'||base==='storm-arrow'||base==='reducer-round'){
      const sleep=base==='slumber-arrow',shrink=base==='reducer-round';
      const duration=shrink?(crit?minute:{unit:'rounds' as const,value:1+Math.floor(Math.random()*4)}):one;
      if(sleep && crit)effects.push(cond('slowed',1,one));
      if(shrink)effects.push(cond('enfeebled',crit?2:1,duration));
      const rules=shrink?[{key:'CreatureSize',value:'tiny',reach:{override:0}}]:sleep?
        [{key:'FlatModifier',selector:'speed',type:'status',value:-5}]:
        [{key:'FlatModifier',selector:'ranged-attack-roll',type:'circumstance',value:-2},{key:'FlatModifier',selector:'fly-speed',type:'circumstance',value:-10}];
      const name=combatCard(base)!.name;
      await target.createEmbeddedDocuments('Item',[{name,type:'effect',system:{slug:'lodge-'+base,rules,duration:{...duration,expiry:'turn-start',sustained:false}}}]);
      notes.push(name+' · '+duration.value+(duration.unit==='minutes'?' мин.':' раунд.'));
    }
    if(base==='ashen')effects.push(cond('confused',undefined,crit&&gear.rule==='greaterAshen'?minute:{unit:'rounds',value:1}));
    if(base==='brilliant')effects.push(cond('blinded',undefined,{unit:'rounds',value:1}));
    if(base==='frost')effects.push(cond('slowed',1,round));
    if(base==='thundering')effects.push(cond('deafened',undefined,gear.rule==='greaterThundering'?null:crit?{unit:'hours',value:1}:minute));
    if(base==='impactful')notes.push('Оттолкните цель на '+(gear.rule==='greaterImpactful'?10:5)+' футов');
    if(base==='astral')notes.push('Изгоните вселившееся существо');
    if(base==='anchoring')notes.push('Примените пространственный якорь к цели');
    if(base==='earthbinding')notes.push('Опустите летающую цель на землю по правилам заклинания');
    if(base==='necrobinding-serum')notes.push('Нежить не может действовать враждебно против создателя сыворотки');

    if(base==='antler-arrow')effects.push(cond('immobilized'));
  }
  if(base==='giantKilling')effects.push(cond('enfeebled',outcome==='criticalSuccess'?1:crit?4:2,fail?minute:round));
  if(effects.length)notes.push(...await applyActivationConditions(target,actor,weapon,effects,{nowSeconds:now}));
  return notes;
}
