import React,{useState,useRef,useEffect} from 'react';
import {ChevronRight,Download,Plus,Search,SlidersHorizontal,X,FileSpreadsheet} from 'lucide-react';
import {FiscalMetric} from './WorkPresentation.jsx';
import {categories,exits,operations,blank,amounts,updateAsset,validateAsset,addMovement,saveEntries,splitAsset,euro,dateText} from './asset-book.js';
import {downloadBook} from './asset-export.js';
import {todayISO} from './invoice-import.js';
import './asset-book.css';

function Modal({title,close,children}){
 const ref=useRef();
 useEffect(()=>{const d=ref.current;d.showModal();return ()=>d.close();},[]);
 return <dialog className="asset-modal" ref={ref} aria-label={title} onCancel={close}>
  <header><h2>{title}</h2><button className="icon-button" aria-label="Chiudi" onClick={close}><X size={19}/></button></header>{children}</dialog>;
}
function Badge({text}){
 const tone=['Attivo','Ammortizzato'].includes(text)?'success':['Da attivare','Da verificare','Previsto'].includes(text)?'warning':'';
 return <span className={'status-badge status-'+tone}>{text}</span>;
}
const newMove=(year,kind,minDate='')=>({kind,date:[year+'-01-01',minDate].sort().at(-1),amount:'',document:''});
export default function AssetBook({report,tables,onSave,busy,offline,demo}){
 const {year,items,totals:t,issues,warnings}=report;
 const fy=tables.fiscal_years.find(f=>Number(f.fiscal_year)===year);
 const book=fy?.asset_book||{},profile=tables.company_profiles?.[0]?.data;
 const closed=fy?.status!=='open',locked=offline||closed||tables.fiscal_years.some(f=>f.fiscal_year>year&&f.status==='closed');
 const [search,find]=useState(''),[status,filter]=useState(''),[mode,open]=useState(''),[id,pick]=useState(''),[v,set]=useState({}),[error,fail]=useState(''),[notice,notify]=useState('');
 const item=items.find(i=>i.asset.id===id),a=item?.asset,r=item?.row;
 const today=demo?year+'-12-31':todayISO();
 const list=items.filter(({asset:b,row})=>(!status||status===(b.review?'Da verificare':row.status))&&[b.category,b.code,b.description,b.supplier,b.plate,b.serial,b.invoice_number].join(' ').toLowerCase().includes(search.toLowerCase()));
 function show(next,value={},target=id){notify('');fail('');pick(target);set(value);open(next);}
 const close=()=>show('');
 const field=(k,label,type='text',required=false,props={})=>{
  const attributes={required,...props,value:v[k]??'',onChange:e=>set(mode==='edit'?updateAsset(v,k,e.target.value):{...v,[k]:e.target.value})};
  return <label key={k}>{label}{required?' *':''}{Array.isArray(type)?<select {...attributes}><option value="">Seleziona</option>{type.map(s=><option key={s}>{s}</option>)}</select>:<input type={type} {...(type==='number'?{min:0,step:'.01'}:{maxLength:200})} {...attributes}/>}</label>;
 };
 const num=(k,l,req=false,props={})=>field(k,l,'number',req,props);
 const pct=(k,l,req=false,max=100)=>num(k,l,req,{max,step:'.0001'});
 const date=(k,l,req=false)=>field(k,l,'date',req,{max:v.planned?undefined:today});
 const check=(k,l,req=false)=><label className="check"><input type="checkbox" required={req} checked={!!v[k]} onChange={e=>set(mode==='edit'?updateAsset(v,k,e.target.checked):{...v,[k]:e.target.checked})}/>{l}</label>;
 async function submit(e){
  e.preventDefault();fail('');
  try{
   let next,action=mode,assetId=id;
   if(mode==='edit'){
    const entry=validateAsset(v,report,tables,today);assetId=entry.id;
    next=saveEntries(book,[entry]);action=a?'Aggiornamento':'Registrazione';
   }else if(mode==='move'){
    if(v.kind==='Vendita'&&tables.sales_vat_invoices?.some(s=>s.invoice_date?.startsWith(String(year))&&s.invoice_number?.trim().toLowerCase()===v.document.trim().toLowerCase()))throw Error('Vendita già presente nel registro IVA. Verifica prima di registrare la cessione.');
    next=addMovement(book,item,v,year,today);action=v.kind;}
   else if(mode==='split'){next=splitAsset(a,v,book,year);action='Suddivisione fattura';}
   else if(mode==='repair'){next={...book,maintenance:v};action='Manutenzioni';}
   else if(mode==='resolve'){next={...book,resolutions:{...book.resolutions,[v.token]:v.decision}};action=v.label+' · '+(v.decision==='separate'?'costo distinto':'già incluso');}
   else if(mode==='void'){next=saveEntries(book,[{...a,void:true}]);action='Annullamento';}
   else if(mode==='reverse'){
    next={...book,moves:book.moves.filter(m=>m.id!==v.move.id)};action='Storno '+v.move.kind;
   }else return;
   next.history=[...(book.history||[]),{time:new Date().toISOString(),action,asset:assetId,reason:v.reason,before:mode==='reverse'?v.move:mode==='repair'?book.maintenance:a}];
   await onSave(fy,next);close();notify('Registro aggiornato.');
  }catch(err){fail(err.message);}
 }
 const calc=amounts(v),fixed=v.imported||v.group;
 const future=tables.fiscal_years.some(f=>f.fiscal_year>year&&f.asset_book?.moves?.some(m=>m.asset===a?.id));
 const editable=!locked&&!future&&a&&(Number(a.purchase.slice(0,4))===year||(a.previous||a.review&&Number(a.purchase.slice(0,4))<2027)&&year===2027)&&!item.moves.length;
 const exit=exits.includes(v.kind);
 const isDoc=v.kind==='Vendita'||v.kind==='Uso personale'||v.kind==='Furto o perdita';
 const last=item?.moves.at(-1);
 const movementOptions=operations.filter(k=>k!=='Entrata in funzione'||!a?.service&&!item?.moves.some(m=>m.kind===k));
 const plan=item?.plan||[];
 const pending=items.filter(i=>i.asset.planned);
 const btn=(label,fn,Icon=Plus,primary=false)=><button type="button" className={primary?'operational-action':''} disabled={busy} onClick={fn}><Icon size={16}/>{label}</button>;
 return <section className="asset-book">
 <div className="card">
  <div className="asset-toolbar"><h2>Registro dei beni ammortizzabili · {year}</h2><Badge text={closed?'Chiuso':'Provvisorio'}/></div>
  <div className="asset-metrics">{[['Costo beni in registro',t.cost],['Quota deducibile',t.quota],['Fondo ammortamento',t.fund],['Residuo economico',t.remaining]].map(([label,n])=><FiscalMetric key={label} label={label} value={euro(n)}/>)}</div>
  <div className="asset-toolbar"><div>{!locked&&btn('Aggiungi bene',()=>show('edit',blank(year,book),''),Plus,true)}</div>
   <div>{btn('Scarica Excel',()=>downloadBook('xlsx',report,profile,closed).catch(e=>fail(e.message)),FileSpreadsheet)}{btn('Scarica PDF',()=>downloadBook('pdf',report,profile,closed).catch(e=>fail(e.message)),Download)}</div></div>
  {notice&&<p role="status">{notice}</p>}{error&&!mode&&<p role="alert">{error}</p>}
  {locked&&!closed&&!offline&&<p>Riapri prima gli esercizi successivi già consolidati.</p>}
  {[...issues,...warnings].map(msg=><p className="notice warning" key={msg}>{msg}</p>)}
  {report.conflicts?.map(c=><p key={c.token}>{c.label} · {c.decision==='separate'?'Costo distinto':'Escluso dai costi ordinari'} {!locked&&btn('Verifica',()=>show('resolve',c,''),SlidersHorizontal)}</p>)}
  <div className="asset-filters"><label><Search size={16}/><input aria-label="Cerca cespite" type="search" placeholder="Cerca bene, codice o fattura" value={search} onChange={e=>find(e.target.value)}/></label>
  <select aria-label="Filtra per stato" value={status} onChange={e=>filter(e.target.value)}><option value="">Tutti gli stati</option>{[...new Set(items.map(i=>i.asset.review?'Da verificare':i.row.status))].map(s=><option key={s}>{s}</option>)}</select></div>
  <div className="table-scroll"><table><thead><tr>{['Codice','Bene','Acquisto','Costo','Coeff.','Quota ded.','Fondo','Residuo','Stato',''].map(h=><th key={h}>{h}</th>)}</tr></thead>
  <tbody>{list.map(({asset:b,row:p})=><tr key={b.id} onClick={()=>show('details',{},b.id)}><td><button className="cell-edit">{b.code}</button></td><td>{b.description}<small>{b.category}</small></td><td>{dateText(b.purchase)}</td><td>{euro(p.cost)}</td><td>{b.immediate?'Integrale':Number(p.rate)+'%'}</td><td>{euro(p.quota)}</td><td>{euro(p.fund)}</td><td>{euro(p.remaining)}</td><td><Badge text={b.review?'Da verificare':p.status}/></td><td><ChevronRight size={15}/></td></tr>)}</tbody></table>
  {!list.length&&<p className="caption">{items.length?'Nessun bene con questi filtri.':'Aggiungi il primo bene oppure importa la fattura di acquisto.'}</p>}</div>
  {pending.length>0&&<p className="caption">Simulazione esclusa dai totali fiscali · {pending.length} beni previsti · {euro(t.planned)}</p>}
  <details><summary>Riepilogo fiscale e movimenti di cassa</summary><dl>{[['Pagamenti per acquisti',t.cash],['Quota economica',t.charge],['Quota deducibile',t.quota],['Fondo dedotto',t.deducted],['Risultato fiscale delle uscite',t.gain],['Agevolazioni confermate',t.bonus],['IVA detraibile acquisti',t.purchaseVat],['Rettifiche IVA',t.adjustment],['IVA sulle uscite',t.saleVat],['Variazione deducibile manutenzioni',t.carry]].map(([l,x])=><div key={l}><dt>{l}</dt><dd>{euro(x)}</dd></div>)}</dl></details>
  <details><summary>Manutenzioni e quote rinviate</summary>
   {report.repairs.map(m=><p key={m.year}>{m.year} · Eccedenza {euro(m.excess)} · Variazione {year} {euro(m.part)}</p>)}
   {!locked&&btn('Verifica limite del 5%',()=>show('repair',book.maintenance||{base:items.reduce((s,i)=>s+(!i.asset.planned&&i.asset.category!=='Immateriale'&&i.asset.purchase.slice(0,4)<year?Number(i.row.openingTax):0),0).toFixed(2)},''),SlidersHorizontal)}
  </details>
  <details><summary>Cronologia · {year}</summary>{book.history?.length?book.history.slice().reverse().map((h,i)=><p key={i}>{new Date(h.time).toLocaleString('it-IT')} · {items.find(x=>x.asset.id===h.asset)?.asset.code||h.before?.code} · {h.action} {h.reason}</p>):<p>Nessuna modifica registrata.</p>}</details>
 </div>
 {mode&&<Modal close={close} title={({resolve:'Verifica costo',details:a?.description,edit:v.code,move:'Registra movimento',split:'Suddividi fattura',repair:'Manutenzioni',void:'Annulla registrazione',reverse:'Storna ultimo movimento'})[mode]}>
 {mode==='details'?<div className="asset-body">
 <div className="asset-toolbar"><strong>{a.code} · {a.category}</strong><Badge text={r.status}/></div>
 <dl>{[['Acquisto',dateText(a.purchase)],['Entrata in funzione',dateText(a.service||item.moves.find(m=>m.kind==='Entrata in funzione')?.date)],['Pagamento',dateText(a.paid)],['Fornitore',a.supplier],['Fattura',a.invoice_number&&a.invoice_number+' · '+dateText(a.invoice_date)],['Documento',a.document],['Modello',a.model],['Matricola',a.serial],['Targa',a.plate],['Lordo',euro(a.gross)],['IVA detraibile',euro(a.credit)],['IVA indetraibile',euro(Number(a.vat)-Number(a.credit))],['Costo originario',euro(r.original)],['Base fiscale',euro(r.base)],['Deducibilità',a.share+'%'],['Residuo fiscale',euro(r.fiscal)],['Ancora deducibile',euro(r.available)],['Note',a.notes]].filter(x=>x[1]).map(([l,x])=><div key={l}><dt>{l}</dt><dd>{x}</dd></div>)}</dl>
 <details open><summary>Piano di ammortamento · {a.immediate?'integrale':a.rate+'%'}</summary>
 <div className="table-scroll"><table><thead><tr>{['Anno','Coeff.','Quota','Deducibile','Fondo iniz.','Fondo finale','Residuo'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
 {plan.map(p=><tr key={p.year} className={p.year===year?'ledger-total':''}><td>{p.year}<small>{tables.fiscal_years.some(f=>f.fiscal_year==p.year&&f.status==='closed')?'Chiuso':p.year>year?'Previsto':'Aperto'}</small></td><td>{Number(p.rate)}%</td>{['charge','quota','opening','fund','remaining'].map(k=><td key={k}>{euro(p[k])}</td>)}</tr>)}
 </tbody></table></div></details>
 {future&&<p>Correggi prima i movimenti degli anni successivi.</p>}
 {item.moves.map(m=><p key={m.id}>{dateText(m.date)} · {m.kind} · {m.document} {m.amount&& (m.kind==='Quota ridotta'?m.amount+'%':euro(m.amount))}</p>)}
 {r.exit&&<p>Risultato fiscale {euro(r.gain)} · Residuo alla dismissione {euro(r.disposedTax)}</p>}
 <div className="asset-toolbar"><div>{editable&&btn(a.planned?'Conferma acquisto':a.review?'Completa bene':'Modifica',()=>show('edit',{...a,planned:false,vatShare:a.vatShare??(Number(a.vat)?Number((a.credit*100/a.vat).toFixed(4)):0)}),SlidersHorizontal,true)}
 {editable&&a.invoice_number&&!a.planned&&btn('Suddividi fattura',()=>show('split'))}
 {editable&&!a.imported&&!a.group&&btn('Annulla registrazione',()=>show('void'),X)}
 {!locked&&!future&&!a.planned&&!a.review&&!r.exit&&btn('Registra movimento',()=>show('move',newMove(year,movementOptions[0],last?.date||a.service||a.purchase)),Plus,true)}
 {!locked&&!future&&last&&Number(last.date.slice(0,4))===year&&btn('Storna ultimo movimento',()=>show('reverse',{move:last}),X)}</div></div>
 </div>:<form onSubmit={submit}><div className="asset-body">
 {mode==='edit'&&<>
  <h3>Anagrafica</h3>
  {!fixed&&<div className="asset-flags">{check('planned','Acquisto previsto')}{year===2027&&check('previous','Acquistato nel forfettario')}</div>}
  <div className="asset-grid">{field('description','Descrizione','text',true)}{field('category','Categoria',Object.keys(categories),true)}
   {field('model','Marca e modello')}{field('serial','Numero di serie')}
   {v.category==='Autovettura'&&<>{field('plate','Targa','text',true)}<label>Veicolo collegato<select value={v.vehicle||''} onChange={e=>set({...v,vehicle:e.target.value})}><option value="">Nessuno</option>{tables.vehicles?.map(car=><option key={car.id} value={car.id}>{car.plate||car.description||car.name||'Auto'}</option>)}</select></label>{check('redemption','Riscatto del leasing')}</>}
   {field('purchase','Acquisto','date',true,{readOnly:!!fixed,max:v.planned?undefined:today})}{date('service','Entrata in funzione')}{date('paid','Pagamento')}
   {field('supplier','Fornitore','text',false,{readOnly:!!fixed})}{field('taxId','Partita IVA fornitore')}{field('invoice_number','Numero fattura','text',false,{readOnly:!!fixed})}
   {field('invoice_date','Data fattura','date',false,{readOnly:!!fixed})}{field('received','Ricezione','date',false,{readOnly:!!v.imported})}{field('registered','Registrazione IVA','date',false,{readOnly:!!v.imported})}
   {field('document','Altro documento o percorso archivio')}{field('notes','Note')}
  </div>
  <h3>Importi e trattamento fiscale</h3>
  {v.category==='Autovettura'&&<p className="caption">Per il riscatto inserisci solo il prezzo di riscatto. I canoni restano in Auto.</p>}
  <div className="asset-grid">
   {num('gross','Costo IVA compresa (€)',true,{readOnly:!!fixed})}
   {!fixed&&pct('vatRate','Aliquota IVA (%)')}{num('vat','IVA documento (€)',true,{readOnly:!!fixed})}
   {num('vatShare','IVA detraibile (%)',true,{max:100,step:'.0001',readOnly:!!fixed||v.previous})}
   {num('extras','Oneri accessori netti (€)')}{pct('share','Deducibilità (%)',true)}
   {num('cap','Massimale fiscale (€)',v.category==='Autovettura')}
   {!v.immediate&&!v.previous&&pct('rate','Coefficiente ordinario (%)',true)}
   {calc.cost>0&&calc.cost<=516.46&&!v.previous&&v.category!=='Immateriale'&&check('immediate','Deduzione integrale entro 516,46 €')}
  </div>
  <p>IVA detraibile <b>{euro(calc.credit)}</b> · Costo originario <b>{euro(calc.cost)}</b> · Base fiscale <b>{euro(calc.base)}</b></p>
  {v.previous?check('transitionChecked','Ho verificato il passaggio di regime e le eventuali rettifiche IVA'):check('verified','Confermo aliquote, limiti e coefficienti suggeriti per questo bene',true)}
 </>}
 {mode==='move'&&<>
  <div className="asset-grid"><label>Operazione<select value={v.kind} onChange={e=>set(newMove(year,e.target.value,last?.date||a.service||a.purchase))}>{movementOptions.map(k=><option key={k}>{k}</option>)}</select></label>
  {date('date','Data movimento',true)}
  {v.kind!=='Entrata in funzione'&&v.kind!=='Smaltimento'&&num('amount',({'Vendita':'Prezzo netto IVA (€)','Uso personale':'Valore normale (€)','Furto o perdita':'Indennizzo (€)','Quota ridotta':'Coefficiente effettivo (%)','Rettifica IVA':'Credito (+) o debito (−) in €','Agevolazione':'Extra deduzione annua (€)'})[v.kind]||'Variazione economica (€)',true,{min:v.kind==='Rettifica IVA'?undefined:0})}
  {['Incremento','Rivalutazione','Svalutazione'].includes(v.kind)&&num('recognized','Variazione fiscale (€)',true)}
  {isDoc&&num('vat','IVA dovuta (€)',true)}
  {exit&&<>{num('expenses','Oneri di cessione (€)')}{pct('exitRate','Coeff. fino alla dismissione (%)')}{a.previous&&v.kind!=='Vendita'&&num('confirmedResult','Risultato fiscale confermato (€)',true,{min:undefined})}</>}
  {field('document','Riferimento documento o norma','text',true)}{field('notes','Note')}
  </div>
  {v.kind==='Rettifica IVA'&&<><p>IVA originaria {euro(a.vat)} · detratta {euro(a.credit)}. La rettifica di passaggio al regime ordinario resta nella dichiarazione annuale.</p>{!a.previous&&check('monthly','Imputa la rettifica alla liquidazione del mese')}</>}
  {v.kind==='Rettifica IVA'&&a.previous&&a.service&&Number(a.rate)<=25&&Number(r.original)>516.45&&<p>Stima da verificare per bene mobile con IVA interamente detraibile · {Math.max(0,Number(a.service.slice(0,4))+5-year)} quinti residui · {euro(Number(a.vat)*Math.max(0,Number(a.service.slice(0,4))+5-year)/5)}. Nessuna applicazione automatica.</p>}
  {exit&&<p>Residuo fiscale iniziale {euro(Number(r.openingTax)-Number(r.openingUsed))}. Senza coefficiente di uscita la quota dell’anno sarà zero. Registra qui la cessione una sola volta, separatamente dalle provvigioni.</p>}
  {check('confirmed','Confermo documentazione, trattamento fiscale e IVA del movimento',true)}
 </>}
 {mode==='split'&&<><p>Fattura {a.invoice_number} · {euro(a.gross)}. Indica la parte del secondo bene. Il resto rimane sul primo. Completa poi le due schede.</p>
  <div className="asset-grid">{field('description','Secondo bene','text',true)}{num('gross','Lordo (€)',true)}{num('vat','IVA (€)',true)}{num('credit','IVA detraibile (€)',true)}</div></>}
 {mode==='resolve'&&<><p>{v.label}</p><label>Come considerare questo importo<select required value={v.decision||''} onChange={e=>set({...v,decision:e.target.value})}><option value="">Seleziona</option><option value="included">Già incluso nei cespiti</option><option value="separate">Costo distinto da mantenere</option></select></label></>}
 {mode==='repair'&&<><p>Indica le sole manutenzioni soggette al limite, già comprese tra i costi dedotti. Escludi contratti periodici e beni di terzi quando previsto.</p><div className="asset-grid">{num('base','Base verificata (€)',true)}{num('amount','Spese rilevanti (€)',true)}{field('document','Documentazione','text',true)}</div><p>Limite {euro(v.base*.05)} · Eccedenza ripartita nei cinque anni successivi {euro(Math.max(0,Number(v.amount||0)-v.base*.05))}</p></>}
 {['reverse','void'].includes(mode)&&<>{field('reason','Motivazione della correzione','text',true)}{check('confirmed','Confermo la correzione e il ricalcolo delle quote',true)}</>}
 {error&&<p className="notice error" role="alert">{error}</p>}</div>
 <footer><button type="button" onClick={close}>Annulla</button><button type="submit" className="primary" disabled={busy}>Salva</button></footer></form>}
 </Modal>}
 </section>;
}
