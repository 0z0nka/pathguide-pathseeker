/** Снимок правил из справочника PF2e. Пересобрать после импорта базы. */
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const db=new DatabaseSync(resolve(import.meta.dirname,'../../../data/library.db'),{readOnly:true});
const rows=db.prepare(`select d.uuid,d.slug,d.name,d.level,d.data,d.ru,e.item_type,e.subtype,e.usage,a.data as aff
 from documents d join equipment_index e on d.id=e.doc_id left join afflictions a on a.uuid=d.uuid order by d.slug`).all();
const cards={};
const counts={};
const ids=new Map(db.prepare('select uuid,slug from documents').all().map(r=>[r.uuid,r.slug]));
for (const row of rows) {
  const {slug,uuid,name,level,usage}=row;
  const s=JSON.parse(row.data).system;
  const traits=s.traits.value;
  const kind=usage?.startsWith('etched-')?'rune':row.item_type==='ammo'?'ammo':
    row.item_type==='weapon' && traits.includes('bomb')?'bomb':traits.includes('staff')?'staff':
    traits.includes('spellheart')?'spellheart':row.subtype;
  if (!['rune','ammo','bomb','staff','wand','spellheart','scroll','drug','poison','potion','mutagen','elixir','oil','fulu','talisman'].includes(kind)) continue;
  const text=s.description.value;
  const affliction=row.aff ? JSON.parse(row.aff) : undefined;
  const delivery=kind==='poison'?(slug==='darkening-poison'?'injury':slug.startsWith('green-dragons-breath-')?'potion':
    slug==='envenomed-snare'?'snare':slug==='greengut'?'ingested':slug.startsWith('toadskin-')?'skin':
    traits.find(t=>['injury','inhaled','contact','ingested'].includes(t))):undefined;
  const checks=Array.from(text.matchAll(/@Check\[(?:type:)?(will|reflex|fortitude)\|dc:(\d+)([^\]]*)\]/gi),m=>({statistic:m[1],dc:Number(m[2]),basic:m[3].includes('basic')}));
  const damages=Array.from(text.matchAll(/@Damage\[\(?([\dd+-]+)\)?\[(persistent,)?([a-z-]+)\]/gi),m=>({formula:m[1],type:m[3],persistent:!!m[2]||m[3]==='bleed'}));
  const links=Array.from(text.matchAll(/@UUID\[([^\]]+)\]/g),m=>m[1]);
  const effects=links.filter(x=>x.includes('-effects.Item.') && ids.has(x));
  const spells=links.filter(x=>x.includes('spells-srd.Item.') && ids.has(x));
  const temp=/(?:gain|and) (\d+) temporary hit points/i.exec(text);
  const card={kind,uuid,name,level,usage,delivery,affliction,checks,damages,effects,spells,temporary:temp?Number(temp[1]):undefined,
    incapacitation:traits.includes('incapacitation')||/traits:[^\]]*incapacitation/.test(text),
    activate:/<strong>Activate/i.test(text),critical:kind==='rune' && /critical/i.test(text)};
  if (kind==='rune') {
    const key=slug.replace(/-(greater|major|true|lesser|moderate)$/,(_,x)=>'').replace(/-lastwall$/,'');
    const parts=key.split('-');
    if(slug.match(/-(greater|major|true|lesser|moderate)$/))parts.unshift(slug.split('-').at(-1));
    const names={animated:'dancing',vitalizing:'disrupting','vitalizing-greater':'greaterDisrupting',quickstrike:'speed','spell-reservoir':'spellStoring','energy-resistant':'fireResistant','energy-resistant-greater':'greaterFireResistant','energy-absorbing':'fireAbsorbing','energy-absorbing-greater':'greaterFireAbsorbing'};
    card.rune=names[slug]??parts.map((p,i)=>i===0?p:p.charAt(0).toUpperCase()+p.slice(1)).join('');
  }
  if(cards[slug])throw Error('Повтор '+slug);
  cards[slug]=Object.fromEntries(Object.entries(card).filter(([,v])=>(!!v||v===0) && (!Array.isArray(v)||v.length)));
  counts[kind]=(counts[kind]??0)+1;
}
console.log(counts);
if (Object.keys(cards).length!==1824) throw Error('Проверить границы запуска');
writeFileSync(resolve(import.meta.dirname,'../src/engine/combat-cards.json'),'{\n'+Object.entries(cards).map(([k,v])=>'  '+JSON.stringify(k)+': '+JSON.stringify(v)).join(',\n')+'\n}\n');
db.close();
