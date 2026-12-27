import {categories,euro} from './asset-book.js';
import {cents,money,validDate} from './invoice-import.js';

const ensure=(ok,msg)=>{if(!ok)throw Error(msg)};
const key=r=>Number(r.rate)+'|'+(r.nature||'').trim();
const ratio=(n,d)=>(n+d/2n)/d;
const percent=s=>{
 const raw=String(s).replace(',','.');
 ensure(/^\d{1,3}(\.\d{1,4})?$/.test(raw)&&Number(raw)<=100,'Percentuale non valida.');
 return BigInt(Math.round(Number(raw)*10000));
};
const currency=v=>String(v||'').replace(/([.,]\d\d)0+$/,'$1');
const guesses=[['Monitor e periferiche',/monitor|stampante|scanner|tastiera|mouse|periferic/i],['Telefono',/telefono|smartphone|iphone|cellulare/i],['Tablet',/tablet|ipad/i],['PC',/\bpc\b|notebook|computer|macbook|laptop|desktop/i],['Mobili da ufficio',/scrivania|armadio|sedia|poltrona|mobile ufficio/i]];
export function draftLine(l={}){
 const category=guesses.find(([,r])=>r.test(l.description))?.[0]||'';
 return {description:(l.description||'').slice(0,200),quantity:String(l.quantity||1).replace(/[.,]0+$/,''),amount:currency(l.amount),rate:l.rate??'22',nature:l.nature||'',category,creditPct:'100',share:category==='Telefono'?80:100,coefficient:categories[category]||'',method:'auto',together:false,plate:'',expenseId:''};
}
export function changeLine(l,k,v,cats){
 const next={...l,[k]:v};
 if(k==='category')Object.assign(next,{share:['Telefono','Autovettura'].includes(v)?80:100,coefficient:categories[v]||'',method:'auto',expenseId:'',creditPct:'100'});
 if(k==='expenseId')next.creditPct=Number((Number(cats.find(c=>c.id===v)?.vat_deductible_rate||0)*100).toFixed(4));
 return next;
}
export function allocate(lines,groups){
 const sums=new Map();
 for(const g of groups){
  const k=key(g),s=sums.get(k)||{base:0n,vat:0n,used:0n,allocated:0n};
  s.base+=cents(g.base);s.vat+=cents(g.vat);sums.set(k,s);
 }
 let count=0;
 const rows=lines.map((l,i)=>{
  const s=sums.get(key(l)),base=cents(l.amount),expense=l.category==='Spesa ordinaria';
  ensure(s?.base&&base>0n&&s.used+base<=s.base,'Controlla imponibile e aliquota della riga '+(i+1)+'.');
  s.used+=base;
  const vat=ratio(s.used*s.vat,s.base)-s.allocated;s.allocated+=vat;
  const credit=ratio(vat*percent(l.creditPct),1000000n);
  const n=l.together||expense?1:Number(l.quantity);
  ensure(Number(l.quantity)>0&&Number.isInteger(n)&&n>=1,'Verifica la quantità o seleziona bene unico.');
  count+=n;ensure(count<=500&&base>=BigInt(n),'Verifica quantità e costo per unità (massimo 500 unità).');
  const split=(num,j)=>ratio(num*BigInt(j+1),BigInt(n))-ratio(num*BigInt(j),BigInt(n));
  const parts=Array.from({length:n},(_,j)=>{
   const net=split(base,j),ded=split(credit,j),tax=ded+split(vat-credit,j),cost=net+tax-ded;
   const eligible=!expense&&cost<=51646n&&l.category!=='Immateriale';
   return {gross:money(net+tax),vat:money(tax),credit:money(ded),cost:money(cost),immediate:eligible&&l.method!=='plan',eligible};
  });
  const costs=parts.map(p=>Number(p.cost)),min=Math.min(...costs),max=Math.max(...costs);
  return {parts,expense,credit,unit:min===max?euro(min):euro(min)+' – '+euro(max),eligible:parts.some(p=>p.eligible)};
 });
 ensure(rows.length&&[...sums.values()].every(s=>s.used===s.base),'La somma delle righe deve coincidere con il riepilogo per ogni aliquota IVA.');
 return {rows,credit:money(rows.reduce((n,r)=>n+r.credit,0n))};
}
export function prepareBatch(lines,allocation,options,tables,p,today){
 const purchase=validDate(options.assetPurchaseDate||p.invoice_date,today);
 const fy=tables.fiscal_years.find(f=>+f.fiscal_year===Number(purchase.slice(0,4)));
 ensure(fy?.status==='open'&&+fy.fiscal_year>=2027&&[p.invoice_date,p.payment_date,p.registered_date].every(d=>d>='2027-01-01'),'Verifica gli anni aperti e il passaggio dal forfettario.');
 const service=options.service?validDate(options.service,today):'';
 ensure(!service||service>=purchase&&service.slice(0,4)===purchase.slice(0,4),'Verifica l’entrata in funzione o lasciala vuota per attivare i beni più avanti.');
 const items=[];let immediate=0,plans=0,expenses=0;
 lines.forEach((l,i)=>{
  const {parts,expense}=allocation.rows[i];
  ensure(l.description.trim()&&l.description.length<=200&&l.category,'Completa descrizione e categoria della riga '+(i+1)+'.');
  const cat=expense&&tables.cost_categories.find(c=>c.id===l.expenseId&&c.fiscal_year_id===p.economic_year_id);
  if(expense)ensure(cat&&!['pc','telefono_tablet','penale_km'].includes(cat.code),'Seleziona la categoria di spesa.');
  else{
   ensure(Object.hasOwn(categories,l.category),'Categoria non valida.');
   ensure(percent(l.share)<=(['Telefono','Autovettura'].includes(l.category)?800000n:1000000n),'Verifica la deducibilità della riga '+(i+1)+'.');
   if(l.category==='Autovettura')ensure(l.plate.trim()&&parts.length===1,'Indica una targa per ogni auto.');
  }
  for(const [j,part] of parts.entries()){
   const auto=expense?['rate_auto','carburante','autostrada','manutenzione_auto','assicurazione','bollo'].includes(cat.code):l.category==='Autovettura';
   if(expense&&auto)ensure(tables.vehicles?.length===1,'Verifica il veicolo associato alla spesa.');
   if(expense)expenses++;
   else if(part.immediate)immediate++;
   else{ensure(percent(l.coefficient)>0n,'Indica il coefficiente per '+l.description+'.');plans++;}
   items.push({...part,description:l.description.trim(),category:l.category,expenseId:cat?.id,vehicle:expense&&auto?tables.vehicles[0].id:null,auto,
    share:expense?0:Number(String(l.share).replace(',','.')),rate:expense||part.immediate?0:Number(String(l.coefficient).replace(',','.')),vatRate:Number(l.rate),nature:l.nature,vatShare:Number(String(l.creditPct).replace(',','.')),plate:l.plate,line:i+1,unit:j+1});
  }
 });
 ensure(immediate+plans,'Seleziona almeno un bene o registra la fattura come spesa ordinaria.');

 Object.assign(p,{purchase_kind:'batch',asset_year_id:fy.id,asset_revision:fy.asset_revision??0,asset_purchase_date:purchase,service,items,vat_category:items.every(x=>x.auto)?'auto':'altro'});
 return [immediate+' beni a deduzione integrale · '+plans+' in ammortamento · '+expenses+' spese ordinarie','Una sola registrazione IVA per la fattura'];
}
