import type { Patch } from '../patch.ts';

const strengths: Record<string, [string,number,string,string?]> = {
  lesser: ['малый',5,'1'], moderate: ['средний',10,'1d4'],
  greater: ['большой',15,'1d6','3d6'], major: ['сильный',20,'2d6','4d6'],
};

const spellCast = '<p><strong>Активация:</strong> @UUID[Compendium.pf2e.actionspf2e.Item.aBQ8ajvEBByv45yz]{Сотворение заклинания}</p>';
const daily = '<p><strong>Частота:</strong> раз в день</p>';
function translate(slug: string, original: string): [string,string] | null {
  const use='<p><strong>Активация:</strong> @Glyph[Action 1] (@Trait[Manipulate]{воздействие})</p><hr />';
  if(slug==='mobile')return ['Подвижный','<p>Эта руна на доспехе придаёт вам лёгкость. Один раз за ход при совершении Шага вы можете пройти ещё 5 футов.</p>'];
  if(slug==='toilers-gruel')return ['Похлёбка невольника',use+
    '<p>Главный ингредиент этой пресной голубой кашицы с меловым привкусом — меняющий память гриб цитиллеш, который так ценят деро. Хрингары кормят ею пленников, чтобы те теряли воспоминания и становились покладистее. Новая порция во время действия предыдущей заново запускает отсчёт максимальной длительности. Потеря памяти на третьей стадии накапливается.</p>'+
    '<p><strong>Спасбросок:</strong> @Check[fortitude|dc:19]</p><p><strong>Максимальная продолжительность:</strong> 3 дня</p>'+
    '<p><strong>Стадия 1:</strong> @UUID[Compendium.pf2e.conditionitems.Item.e1XGnhKNSQIm5IXg]{Одурманен 1} (10 минут)</p>'+
    '<p><strong>Стадия 2:</strong> Одурманен 1, воспоминания о последнем часе навсегда исчезают (1 час)</p>'+
    '<p><strong>Стадия 3:</strong> Одурманен 1, воспоминания о предыдущем дне затуманены. Чтобы вспомнить события этого дня, кроме самых простых и привычных, нужен успешный спасбросок @Check[will|dc:19] (1 день)</p>'];
  if(/^(martial-mayhem-mutagen|megaphone-mutagen|night-sky-elixir)-/.test(slug)){
    const tier=slug.split('-').at(-1)!;
    const i=['lesser','moderate','greater','major'].indexOf(tier);
    const suffix=' ('+strengths[tier]![0]+')';
    const effect=original.match(/<p>@UUID\[Compendium\.pf2e\.equipment-effects[^<]+<\/p>/)?.[0]??'';
    const time='<p>Длительность — '+['1 минута','10 минут','1 час','1 час'][i]+'.</p>';
    if(slug.startsWith('night-sky'))return ['Эликсир ночного неба'+suffix,use+
      '<p>Серебряная стружка, очищенная тайным алхимическим способом, сияет в густом чёрном масле, как звёзды в ночном небе. Серебро отчасти защищает от дьяволов. На '+['10 минут','1 час','8 часов'][i]+' вы получаете бонус предмета +'+(i+1)+' к спасброскам против эффектов, созданных дьяволами, и сотворённых ими сакральных заклинаний.</p>'+effect];
    if(slug.startsWith('megaphone'))return ['Мутаген громкого голоса'+suffix,use+'<p>Живот раздувается, диафрагма крепнет, и голос становится громче.</p>'+time+
      '<p><strong>Преимущество:</strong> Бонус предмета +'+(i+1)+' к проверкам навыков при слуховых действиях, кроме Обмана и Дипломатии. Дистанция ваших слуховых действий и заклинаний увеличивается на '+[10,15,20,40][i]+' футов.</p>'+
      '<p><strong>Недостаток:</strong> Штраф −2 к Стойкости, Обману, Дипломатии и Скрытности.</p>'+effect];
    return ['Мутаген боевой сумятицы'+suffix,use+'<p>Чувства обостряются. Множество тактических возможностей сбивает с толку врагов, а порой и вас самих.</p>'+time+
      '<p><strong>Преимущество:</strong> Бонус предмета +'+(i+1)+' к проверкам навыков для Разоружения, Захвата, Перемещения, Толчка и Опрокидывания. Удары ближнего боя наносят дополнительно '+['1','1d4','1d6','2d6'][i]+' точного урона существам, @UUID[Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg]{застигнутым врасплох}. При успешной атаке ближнего боя цель застигнута врасплох для следующей вашей атаки по ней до начала вашего следующего хода.'+
      (i===3?' При критическом успехе она также неуклюжа 1 до начала вашего следующего хода.':'')+'</p>'+
      '<p><strong>Недостаток:</strong> Штраф −2 к Воле, проверкам навыков на основе Интеллекта и Распознаванию намерений. При провале атаки ближнего боя вы @UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{неуклюжи 1} до конца своего следующего хода.</p>'+effect];
  }
  if (slug.startsWith('metabolism-booster-')) {
    const [grade,res,bonus,returnDamage] = strengths[slug.split('-').at(-1)!]!;
    return ['Ускоритель метаболизма ('+grade+')',
      '<p><strong>Активация:</strong> @Glyph[Action 1] (@Trait[Manipulate]{воздействие})</p><hr />'+
      '<p>Прожорливые секмины создали этот мутаген, чтобы каждый день есть досыта и не страдать от переедания. Изменённый состав позволяет превращать избыток калорий в магическую энергию.</p>'+
      '<p><strong>Преимущество:</strong> На 1 минуту вы получаете сопротивление '+res+' магическому урону. При попадании атакой заклинанием добавьте '+bonus+' урона силой.'+
      (returnDamage ? ' Кроме того, существо, которое наносит вам урон безоружной атакой или оружием ближнего боя без досягаемости, получает '+returnDamage+' урона силой.' : '')+'</p>'+
      '<p><strong>Недостаток:</strong> Вы @UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{неуклюжи 1}, @UUID[Compendium.pf2e.conditionitems.Item.MIRkyAjyBeXivMa7]{ослаблены 1} и @UUID[Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw]{утомлены}, пока плотно не поедите. На еду нужно хотя бы 10 минут.</p>'];
  }
  if (slug.startsWith('jesters-bell')) {
    const i = slug.endsWith('-major') ? 2 : slug.endsWith('-greater') ? 1 : 0;
    const spells = ['4gBIw4IDrSfFHik4','tlSE7Ly8vi1Dgddv','hoR6w8BqX2F35Tdx','hoR6w8BqX2F35Tdx','LiGbewa9pO0yjbsY'];
    return ['Колокольчик шута'+['',' (большой)',' (сильный)'][i],
      '<p>Этот круглый латунный колокольчик всегда блестит и звенит, когда кто-нибудь смеётся. КС заклинаний колокольчика — '+[19,23,27][i]+'.</p>'+
      '<p><strong>Доспех:</strong> Вы получаете сопротивление '+[2,5,10][i]+' ментальному урону и бонус предмета +1 к спасброскам против ментальных эффектов.</p>'+
      '<p><strong>Оружие:</strong> После сотворения ментального заклинания с помощью колокольчика оружие дрожит, издавая звук, похожий на смех. Ваш следующий Удар злит цель. До начала вашего следующего хода она получает штраф предмета −1 к проверкам навыков и Ударам, направленным на других существ. Если до конца своего следующего хода вы не совершите Удар, смех стихнет без эффекта.</p>'+
      spells.slice(0,[2,3,5][i]).map((id,j)=>'<hr />'+spellCast+(j ? daily : '')+'<p><strong>Эффект:</strong> Вы сотворяете @UUID[Compendium.pf2e.spells-srd.Item.'+id+']'+(j===3?' 4-го ранга':'')+'.</p>').join('')];
  }
  if (slug==='staff-of-imperious-echo' || slug==='staff-of-sverenagati') {
    const echo = slug.endsWith('echo');
    const list = original.split('from its list.</p><hr />')[1]!
      .replaceAll('Cantrip','Чары').replace(/(\d+)(?:st|nd|rd|th)<\/strong>/g,'$1-й</strong>')
      .replace('snakes only','только змеи').replace(' only)',' — только это существо)');
    return [echo?'Посох властного эха':'Посох Сверенагати', (echo ?
      '<p>Глава наземного культа Йига носил этот разящий посох +3 с сильной руной разящего оружия и большой руной удара как знак своего положения. Держа посох, вы получаете бонус обстоятельства +2 к Дипломатии и Запугиванию против напуганных существ и тех, на кого действует ваше ментальное заклинание.</p>'+
      '<p><strong>Активация — Воспоминание:</strong> @Glyph[Action 1] (концентрация)</p><p><strong>Частота:</strong> раз в раунд</p><hr /><p><strong>Эффект:</strong> Опыт прошлых воплощений даёт вам бонус состояния +2 к проверкам навыков, чтобы @UUID[Compendium.pf2e.actionspf2e.Item.1OagaWtBpVXExToo], до начала вашего следующего хода. Пока действует эффект, при @UUID[Compendium.pf2e.actionspf2e.Item.HCl3pzVefiv9ZKQW]{Помощи} союзнику успех даёт ему бонус обстоятельства +2 вместо +1. Любой худший результат становится успехом. Критический успех не меняется.</p>' :
      '<p>Этот посох +3 с сильной руной разящего оружия, большими рунами разложения и устрашения сделан из почерневшего позвоночника Катафраксаса, гигантской гадюки древнего царя секминов. Держа посох, вы получаете бонус обстоятельства +1 к Принуждению, Произведению впечатления, Просьбе и Лжи в отношении змеелюдов и других подданных империи секминов.</p>'+
      '<p><strong>Активация — Призрачные змеи:</strong> @Glyph[Action 2] (концентрация)</p>'+daily+'<hr /><p><strong>Эффект:</strong> С навершия срывается клубок призрачных змей и атакует 3 существ в пределах 60 футов. Каждое получает @Damage[4d6[spirit],4d6[persistent,poison]] (@Check[reflex|dc:43|basic|options:inflicts:persistent-damage|traits:concentrate]{простой спасбросок Рефлекса}). При критическом провале цель также @UUID[Compendium.pf2e.conditionitems.Item.xYTAsEpcJE1Ccni3]{замедлена 1}, пока получает продолжительный урон ядом.</p>')+
      '<hr />'+spellCast+'<p><strong>Эффект:</strong> Вы тратите заряды посоха, чтобы сотворить заклинание из его списка.</p><hr />'+list];
  }
  return null;
}

export function equipmentPatch(doc: Record<string,unknown>, patch: Patch | null): Patch | null {
  const system = doc.system as { slug:string; description:{value:string} };
  const slug = system.slug ?? '';
  const original = system.description.value;
  const translated = translate(slug,original);
  if (translated) return { name:translated[0],system:{description:{value:translated[1]}} };
  const description = (patch?.system as Patch)?.description as Patch;
  if(description && typeof description.value==='string'){
    // В русском модуле есть ссылки на отсутствующую страницу. Сохраняем видимый термин.
    description.value=description.value.replace(/@UUID\[Compendium\.pf2e-ru\.journals\.JournalEntry\.TE5vtCwJvYQ6Lcjk\.JournalEntryPage\.IUMmAe6m8ilq2OQ3\]\{([^}]+)\}/g,'$1');
  }
  if(slug==='viper-arrow' && description){
    description.value=String(description.value).replace('pf2e.pathfinder-bestiary.Actor.lFlXmieuHTBIonhj','pf2e.pathfinder-monster-core.Actor.1uVwkGlqYzyWaDMy');
  }
  if(slug==='foxglove-token-major' && description){
    description.value=String(description.value).replace('равен 24','равен 29').replace('сопротивление 5','сопротивление 10').replace('1d6','1d8')+
      '<hr />'+spellCast+daily+'<p><strong>Эффект:</strong> Вы сотворяете @UUID[Compendium.pf2e.spells-srd.Item.D31YX7zvRBvenTAz].</p>'+
      '<hr />'+spellCast+daily+'<p><strong>Эффект:</strong> Вы сотворяете @UUID[Compendium.pf2e.spells-srd.Item.KsWhliKfUs3IpW3c] 4-го ранга.</p>';
  }
  if(slug.startsWith('polished-demon-horn-') && description){
    let text=String(description.value).replace(/<p>@UUID\[Compendium\.pf2e\.equipment-effects\.Item\.(?:pr12dSHV4nIyVG5n|tNaFPSbNkcyHS50y|Rfw1T5NXIoeUbJzt|P882YXPpESinSvrJ)\]<\/p>/g,'');
    if(slug==='polished-demon-horn-major'){
      text=text.replace('nplNt08TvokZUxtR] 4-го ранга','4koZzrnMXhhosn0D] 3-го ранга')+
        '<hr />'+spellCast+daily+'<p><strong>Эффект:</strong> Вы сотворяете @UUID[Compendium.pf2e.spells-srd.Item.Jmxru8zMdYMRuO5n] (@Check[will|dc:29|traits:emotion,death,fear,mental,spell]).</p>';
    }
    description.value=text;
  }
  if (slug==='unending-itch') {
    // Один общий интервал и урон на пять разных стадий.
    const expand = (html:string) => html.replace(/<p><strong>(Stages|Стадии) 1[–-]5:?(<\/strong>.*?<\/p>)/i,
      (_,heading,body)=>Array.from({length:5},(_,i)=>'<p><strong>'+(heading==='Stages'?'Stage ':'Стадия ')+(i+1)+body).join(''));
    system.description.value=expand(original);
    if(description) description.value=expand(String(description.value));
  }
  if (slug.startsWith('wand-of-choking-mist-')) {
    // Ссылка на существующую страницу без зависящего от языка якоря.
    const page = (html:string)=>html.replace(/(JournalEntryPage\.OiRwxbfLNUniLg15)#[^\]]+/g,'$1');
    system.description.value=page(original);
    if(description) description.value=page(String(description.value));
  }
  if (slug==='wand-of-fey-flames' && description) {
    description.value='<p>Вырезанная из красного клёна в виде языка пламени палочка тёплая на ощупь.</p><hr />'+spellCast+
      '<p><strong>Частота:</strong> раз в день, плюс перегрузка</p><hr /><p><strong>Эффект:</strong> Вы сотворяете @UUID[Compendium.pf2e.spells-srd.Item.0qaqksrGGDj74HXE]. Пока действует свет, освещённые им существа должны пройти спасбросок Воли против вашей КС заклинаний. При провале они получают штраф состояния −2 к спасброскам Воли против иллюзий и ментальных заклинаний до конца действия света. Вы можете сотворять на этих существ иллюзии и ментальные заклинания с удвоенного расстояния. Это не меняет заклинаний с дистанцией касания или без дистанции.</p><p>@UUID[Compendium.pf2e.equipment-effects.Item.VIzeuA9tQEQ7V1Ib]</p><hr /><p><strong>Требования для создания:</strong> Одно сотворение разоблачающего света.</p>';
  }
  return patch;
}
