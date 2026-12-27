export const categories={
 'PC':20,'Monitor e periferiche':20,'Telefono':20,'Tablet':20,'Mobili da ufficio':12,
 'Autovettura':25,'Attrezzatura':'','Immateriale':'','Altro':''
};
export const exits=['Vendita','Smaltimento','Uso personale','Furto o perdita'];
export const operations=['Entrata in funzione','Incremento','Rivalutazione','Svalutazione','Quota ridotta','Rettifica IVA','Agevolazione',...exits];
export const euro=v=>Number(v||0).toLocaleString('it-IT',{style:'currency',currency:'EUR'});
export const dateText=v=>v?v.split('-').reverse().join('/'):'—';
const year=v=>Number(v?.slice(0,4));
const norm=v=>String(v||'').trim().toLowerCase();
const same=(a,b)=>a.invoice_number&&['invoice_number','supplier','invoice_date'].every(k=>norm(a[k])===norm(b[k]));
const cent=v=>Math.round(Number(v||0)*100);
const check=(condition,message)=>{if(!condition)throw Error(message);};
export function blank(year,book){
 const prefix='CES-'+year+'-';
 const n=Math.max(0,...(book.entries||[]).filter(a=>a.code.startsWith(prefix)).map(a=>Number(a.code.slice(prefix.length))||0))+1;
 return {code:prefix+String(n).padStart(3,'0'),id:crypto.randomUUID(),category:'PC',rate:20,share:100,vatRate:22,vatShare:100,
   purchase:year+'-01-01',gross:'',credit:'0',vat:'0',immediate:false,planned:false};
}
export function amounts(a){
 const vat=cent(a.vat);
 const credit=a.previous?0:a.imported||a.group?cent(a.credit):Math.round(vat*Number(a.vatShare||0)/100);
 const cost=cent(a.gross)-credit+cent(a.extras);
 return {credit:(credit/100).toFixed(2),cost:cost/100,base:Math.min(cost/100,Number(a.cap)||Infinity)};
}
export function updateAsset(a,key,value){
 let b={...a,[key]:value};
 if(key==='category'){
   const auto=value==='Autovettura';
   b={...b,rate:categories[value],share:auto||value==='Telefono'?80:100,cap:auto?'25822.84':'',vehicle:'',redemption:false};
 }
 if(key==='previous'&&value)b={...b,purchase:'2026-01-01',vatShare:0,immediate:false};
 if(key==='previous'&&!value)b.vatShare=100;
 if(['category','rate','share','vatShare','vat','gross','cap','immediate','extras'].includes(key))b.verified=false;
 if(['gross','vatRate'].includes(key)&&!a.imported&&!a.group){
  const pct=Number(b.vatRate||0);
  b.vat=(Math.round(cent(b.gross)*pct/(100+pct))/100).toFixed(2);
 }
 if(key==='invoice_date')for(const k of ['received','registered'])if(!b[k]||b[k]===a.invoice_date)b[k]=value;
 if(key==='purchase'&&!a.invoice_date&&!a.imported)b.invoice_date=b.received=b.registered=value;
 const calc=amounts(b);b.credit=calc.credit;
 if(calc.cost>516.46||b.category==='Immateriale'||b.previous)b.immediate=false;
 else if(key==='gross')b.immediate=true;
 return b;
}
export function validateAsset(a,report,tables,today){
 const y=report.year;
 check(a.description?.trim()&&categories[a.category]!==undefined,'Indica descrizione e categoria.');
 check(a.previous?year(a.purchase)<2027:year(a.purchase)===y,'Verifica anno di acquisto e provenienza.');
 check(!a.previous||y===2027,'Registra i beni del forfettario nell’esercizio di passaggio 2027.');
 check(cent(a.credit)>=0&&cent(a.vat)>=0&&cent(a.extras)>=0&&Number(a.vatShare)>=0&&Number(a.vatShare)<=100,'Controlla IVA e oneri accessori.');
 if(!a.planned){
  check(a.purchase<=today&&(!a.service||a.service<=today)&&(!a.paid||a.paid<=today),'Una data futura richiede un bene previsto.');
  check(a.invoice_number?.trim()&&a.supplier?.trim()&&a.invoice_date||a.document?.trim(),'Inserisci gli estremi della fattura oppure un documento giustificativo.');
  check(!a.service||a.service>=a.purchase&&year(a.service)<=y,'Verifica la data di entrata in funzione.');
  if(a.invoice_number)check(a.supplier?.trim()&&a.invoice_date&&a.invoice_date<=today,'Completa i dati della fattura.');
  if(cent(a.vat)&&!a.previous&&!a.imported){
   check(a.invoice_number&&a.received>=a.invoice_date&&a.registered>=a.received&&year(a.registered)===y&&a.registered<=today,'Controlla fattura, ricezione e registrazione IVA nell’esercizio.');
  }
  if(a.immediate)check(year(a.paid)===y,'Conferma il pagamento nell’anno per la deduzione integrale.');
  const vatDoc=tables.purchase_vat_invoices?.find(i=>same(a,i));
  if(vatDoc&&!a.group&&!a.imported)check(cent(vatDoc.deductible_vat)===cent(a.credit)&&cent(vatDoc.vat_amount)===cent(a.vat)&&vatDoc.registered_date===a.registered,'IVA o registrazione diversa dalla fattura già presente.');
  check(!tables.invoice_imports?.some(i=>i.direction==='ricevuta'&&same(a,{...i,supplier:i.subject})&&!a.imported),'Documento già importato. Usa la registrazione esistente.');
  check(!report.items.some(({asset:b})=>b.id!==a.id&&!b.planned&&!(b.group&&a.group===b.group)&&(same(a,b)||(!a.invoice_number&&norm(a.description)===norm(b.description)&&a.purchase===b.purchase&&cent(a.gross)===cent(b.gross)))),'Possibile duplicato. Per più beni usa “Suddividi fattura”.');
 }
 check(cent(a.gross)>0&&cent(a.gross)>=cent(a.vat)&&cent(a.vat)>=cent(a.credit)&&amounts(a).cost>0,'Controlla gli importi IVA e il costo.');
 check(a.immediate||a.previous||Number(a.rate)>0&&Number(a.rate)<=100,'Indica il coefficiente ordinario.');
 check(a.share!==''&&Number(a.share)>=0&&Number(a.share)<=100,'Deducibilità non valida.');
 if(['Autovettura','Telefono'].includes(a.category))check(Number(a.share)<=80,'Per questa categoria è previsto un massimo dell’80%.');
 if(a.category==='Autovettura')check(Number(a.cap)>0&&Number(a.cap)<=25822.84,'Verifica il massimale auto.');
 if(a.immediate)check(amounts(a).cost<=516.46&&a.category!=='Immateriale','Verifica la soglia per la deduzione integrale.');
 return {...a,review:false,description:a.description.trim(),credit:amounts(a).credit};
}
export function addMovement(book,item,m,yearValue,today){
 const {asset:a,row:r,moves}=item;
 check(!a.planned&&!r.exit&&!a.review,'Completa prima l’acquisto.');
 check(year(m.date)===yearValue&&m.date>=a.purchase&&m.date<=today,'Data movimento non valida.');
 check(m.document?.trim(),'Indica il documento o la motivazione.');
 check(!moves.some(x=>x.date>m.date),'Registra i movimenti in ordine cronologico.');
 check(!moves.some(x=>x.date===m.date&&x.kind===m.kind&&norm(x.document)===norm(m.document)),'Movimento già registrato.');
 if(m.kind==='Entrata in funzione')check(!a.service&&!moves.some(x=>x.kind===m.kind),'Bene già attivato.');
 if(m.kind==='Svalutazione')check(cent(m.amount)<=cent(r.cost)-cent(r.opening)&&cent(m.recognized)<=cent(r.tax)-cent(r.openingUsed),'Svalutazione superiore al valore residuo iniziale.');
 if(m.kind==='Quota ridotta'){
   const first=year(a.service||moves.find(x=>x.kind==='Entrata in funzione')?.date);
   check(first&&!a.immediate&&!a.previous&&Number(m.amount)<=Number(a.rate)/(first===yearValue&&a.category!=='Immateriale'?2:1),'Verifica il coefficiente massimo applicabile.');
   check(!moves.some(x=>x.kind===m.kind&&year(x.date)===yearValue),'Quota già impostata per questo esercizio.');
 }
 if(exits.includes(m.kind))check(!a.service||m.date>=a.service,'Verifica la data di uscita.');
 return {...book,moves:[...(book.moves||[]),{...m,asset:a.id,id:crypto.randomUUID()}]};
}
export function saveEntries(book,entries){
 const ids=new Set(entries.map(a=>a.id));
 return {...book,entries:[...(book.entries||[]).filter(a=>!ids.has(a.id)),...entries]};
}
export function splitAsset(a,other,book,yearValue){
 const first={...a},second={...a,...blank(yearValue,book),description:other.description,purchase:a.purchase,planned:false,imported:a.imported,previous:a.previous};
 check(other.description?.trim()&&a.invoice_number,'Indica il secondo bene e gli estremi della fattura.');
 for(const k of ['gross','vat','credit']){
  const part=cent(other[k]);check(part>=0&&part<=cent(a[k]),'Importi superiori alla fattura.');
  first[k]=((cent(a[k])-part)/100).toFixed(2);second[k]=(part/100).toFixed(2);
 }
 for(const x of [first,second]){
  check(cent(x.gross)>cent(x.vat)&&cent(x.vat)>=cent(x.credit),'Controlla imponibile e IVA delle due parti.');
  x.verified=false;x.group=a.group||a.id;x.review=true;x.service='';x.immediate=false;if(x===second){x.extras=0;x.serial=x.model=x.plate=x.vehicle='';x.redemption=false;}
  x.vatShare=cent(x.vat)?Number((100*cent(x.credit)/cent(x.vat)).toFixed(4)):0;
 }
 return saveEntries(book,[first,second]);
}

