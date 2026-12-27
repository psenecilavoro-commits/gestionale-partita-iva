import {pdfPages} from './company-profile.js';
import {dateText,euro} from './asset-book.js';

const fields={original:'Costo originario',cost:'Costo aggiornato',tax:'Costo fiscale',base:'Base entro il limite',change:'Variazione economica',fiscalChange:'Variazione fiscale',opening:'Fondo iniziale',openingDed:'Fondo dedotto iniziale',charge:'Quota economica',quota:'Quota deducibile',reduced:'Minor quota sotto metà',fund:'Fondo finale prima di uscite',deducted:'Fondo dedotto',remaining:'Residuo economico',fiscal:'Residuo fiscale prima dei limiti',available:'Ancora deducibile',disposedTax:'Residuo alla dismissione',gain:'Risultato fiscale uscita',result:'Risultato economico uscita',purchaseVat:'IVA detraibile acquisti',saleVat:'IVA uscita',adjustment:'Rettifica IVA',bonus:'Agevolazione',cash:'Pagamenti'};
const numeric=(row,map)=>Object.fromEntries(Object.entries(map).map(([k,label])=>[label,Number(row[k]||0)]));
const annual=r=>({Anno:r.year,Stato:r.status,'Coeff. applicato %':Number(r.rate),...numeric(r,fields)});
export function sheets(report){
 const register=[],moves=[],schedule=[];
 for(const {asset:a,row:r,plan,moves:history} of report.items){
  if(a.planned)continue;
  const id={Codice:a.code,Bene:a.description};
  register.push({...id,Categoria:a.category,Modello:a.model,Matricola:a.serial,Targa:a.plate,Acquisto:dateText(a.purchase),
   Attivazione:dateText(a.service||history.find(m=>m.kind==='Entrata in funzione')?.date),Pagamento:dateText(a.paid),Fornitore:a.supplier,
   'P. IVA fornitore':a.taxId,Fattura:a.invoice_number,Data:dateText(a.invoice_date),Documento:a.document,
   Lordo:Number(a.gross),IVA:Number(a.vat),'IVA detraibile':Number(a.credit),'IVA detraibile %':Number(a.vat)?Number((a.credit*100/a.vat).toFixed(3)):0,
   Accessori:Number(a.extras||0),'Limite fiscale':a.cap||'—','Deducibilità %':Number(a.share),'Coeff. ordinario %':a.immediate?'Integrale':Number(a.rate||0),
   ...annual(r),Note:a.notes});
  for(const p of plan.filter(p=>p.year<=report.year))schedule.push({...id,...annual(p)});
  for(const m of history)moves.push({...id,Data:dateText(m.date),Operazione:m.kind,Documento:m.document,Importo:Number(m.amount||0),
    'Riconosciuto fiscalmente':Number(m.recognized||0),Spese:Number(m.expenses||0),IVA:Number(m.vat||0),Note:m.notes});
 }
 return {'Registro cespiti':register,'Storico quote':schedule,Movimenti:moves,
  'Manutenzioni cespiti':report.repairs.map(m=>({Anno:m.year,Base:Number(m.base),Spese:Number(m.amount),Eccedenza:Number(m.excess),'Variazione deducibile':Number(m.part),Documento:m.document}))};
}
export function addAssetSheets(workbook,report,profile={},closed=false){
 const title=[profile.name,profile.vat,profile.taxCode,report.year,closed?'Chiuso':'Provvisorio',new Date().toLocaleDateString('it-IT')].filter(Boolean).join(' · ');
 for(const [name,rows] of Object.entries(sheets(report))){
  const ws=workbook.addWorksheet(name,{views:[{state:'frozen',ySplit:3,xSplit:2}]});
  ws.addRow([title]);ws.addRow([name]);const keys=Object.keys(rows[0]||{});
  ws.addRow(keys).font={bold:true,color:{argb:'FFFFFFFF'}};
  ws.getRow(3).eachCell(c=>c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF405761'}});
  for(const r of rows)ws.addRow(keys.map(k=>r[k]??''));
  keys.forEach((k,i)=>ws.getColumn(i+1).width=Math.min(48,Math.max(17,k.length+5,...rows.map(r=>String(r[k]??'').length+2))));
  if(name==='Registro cespiti'){
   ws.addRow([]);
   for(const [k,label] of Object.entries(fields))if(k in report.totals)ws.addRow([label,Number(report.totals[k])]);
   for(const msg of [...report.issues,...report.warnings])ws.addRow([msg]);
  }
 }
}
export function registerPdf(report,profile={},closed=false){
 const pages=[];let y,ops;
 const text=(x,pos,s,size=10,bold=false)=>{
  const raw=String(s).replace(/[–—]/g,'-').replace(/’/g,"'").replace(/€/g,'EUR').replace(/[^\x20-\xff]/g,'?').replace(/[\\()]/g,'\\$&');
  ops.push('0.18 0.27 0.32 rg BT /F'+(bold?2:1)+' '+size+' Tf '+x+' '+pos+' Td ('+raw+') Tj ET');
 };
 const page=()=>{
  ops=[];pages.push(ops);y=706;
  text(38,788,'Registro dei beni ammortizzabili   /   '+report.year,18,true);
  text(38,763,(profile.name||'Anagrafica da completare').slice(0,68),11,true);
  text(38,745,'P. IVA '+(profile.vat||'-')+'     C.F. '+(profile.taxCode||'-')+'     '+(closed?'Consolidato':'Provvisorio'),10);
  text(38,31,'Elaborato il '+new Date().toLocaleDateString('it-IT'),9);
  text(467,31,report.year+'   /   Pag. '+pages.length,9);
  ops.push('0.82 0.86 0.88 RG 38 729 m 557 729 l S');
 };
 function line(s,bold=false){
  for(const chunk of String(s).match(/.{1,76}/g)||['']){
   if(y<55)page();text(38,y,chunk,bold?11:10,bold);y-=bold?19:12;
  }
 }
 page();
 line('Riepilogo annuale',true);
 for(const [k,l] of Object.entries(fields))if(k in report.totals)line(l+'   '+euro(report.totals[k]));
 line('Manutenzioni - variazione deducibile   '+euro(report.totals.carry));
 for(const msg of [...report.issues,...report.warnings])line(msg);
 for(const [title,rows] of Object.entries(sheets(report))){
  if(!rows.length)continue;
  if(title==='Storico quote'){
   for(const r of rows.filter(r=>r.Anno<report.year)){
    if(y<95)page();line(r.Codice+' - '+r.Anno+' - Quota '+euro(r['Quota economica'])+' - Deducibile '+euro(r['Quota deducibile']));
    line('Fondo '+euro(r['Fondo finale prima di uscite'])+' - Residuo '+euro(r['Residuo economico']));
   }continue;
  }
  for(const r of rows){
   if(y<240||title==='Registro cespiti')page();
   line(title+'   /   '+(r.Codice||r.Anno),true);
   for(const [k,v] of Object.entries(r))if(v!=null&&v!=='')line(k+'   '+(typeof v==='number'&&!k.includes('%')&&k!=='Anno'?euro(v):v));
   y-=12;
  }
 }
 return pdfPages(pages.map(page=>page.join('\n')));
}
export async function downloadBook(format,report,profile,closed){
 let bytes;
 if(format==='pdf')bytes=registerPdf(report,profile,closed);
 else{const {default:Excel}=await import('exceljs');const wb=new Excel.Workbook();addAssetSheets(wb,report,profile,closed);bytes=await wb.xlsx.writeBuffer();}
 const url=URL.createObjectURL(new Blob([bytes],{type:format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 const a=document.createElement('a');a.href=url;a.download='Registro_cespiti_'+report.year+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
