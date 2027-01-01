import InvoiceItems from './InvoiceItems.jsx';
import {draftLine} from './invoice-items.js';
import {ActionIcon} from './WorkPresentation.jsx';
import React,{useState,useRef} from 'react';
import {prepareDocument} from './documents.js';
import {parseInvoiceXML,parseInvoiceText,priorPurchase,planInvoice,suggestCategory,cents,money,todayISO} from './invoice-import.js';

export default function InvoiceImport({demoAssets=false,tables={},inspect,onSave,onReceive,onRefresh,disabled}){
 const asOf=demoAssets?'2027-12-31':todayISO();
 const [direction,setDirection]=useState('ricevuta'),[paymentDate,setPaymentDate]=useState(''),[invoice,setInvoice]=useState(null),[fileName,setFileName]=useState(''),[error,setError]=useState(''),[reading,setReading]=useState(false),[saved,setSaved]=useState(''),[confirmed,setConfirmed]=useState(false);
 const [categoryId,setCategoryId]=useState(''),[principalId,setPrincipalId]=useState(''),[receivedDate,setReceivedDate]=useState(''),[registeredDate,setRegisteredDate]=useState(asOf),[deductibleVat,setDeductibleVat]=useState('');
 const [pendingReceipt,setPendingReceipt]=useState(false);
 const [receiving,setReceiving]=useState(null),[receiptDate,setReceiptDate]=useState('');
 const waiting=direction==='emessa'&&pendingReceipt;
 const pendingInvoices=(tables.invoice_imports||[]).filter(row=>row.direction==='emessa'&&!row.payment_date)
  .sort((a,b)=>a.invoice_date.localeCompare(b.invoice_date));
 const input=useRef(),generation=useRef(0);
 const [purchaseKind,setPurchaseKind]=useState('expense'),[assetDescription,setAssetDescription]=useState(''),[assetPurchaseDate,setAssetPurchaseDate]=useState(''),[assetRate,setAssetRate]=useState(''),[assetVatCategory,setAssetVatCategory]=useState('altro');
 const date=paymentDate||invoice?.invoiceDate||asOf,year=(tables.fiscal_years||[]).find(y=>Number(y.fiscal_year)===Number(date.slice(0,4)));
 const categories=(tables.cost_categories||[]).filter(c=>c.fiscal_year_id===year?.id);
 const subjectKey=direction==='ricevuta'?'supplier':'customer';
 const [items,setItems]=useState([]),[service,setService]=useState('');
 const batch=direction==='ricevuta'&&purchaseKind==='asset'&&Number(invoice?.invoiceDate?.slice(0,4))>=2027;
 const [vatConfirmed,verifyVat]=useState(false),[annualAdjustment,adjust]=useState('');
 const closedReference=direction==='ricevuta'&&invoice&&tables.fiscal_years?.some(f=>f.status==='closed'&&String(f.fiscal_year)===invoice.invoiceDate.slice(0,4));
 const prior=priorPurchase(invoice,{direction,purchaseKind,paymentDate});
 const transition=prior&&invoice.invoiceDate.startsWith('2026-')&&registeredDate.startsWith('2027-');
 function paymentChanged(value){
  setPaymentDate(value);setConfirmed(false);verifyVat(false);adjust('');
  if(!invoice||direction!=='ricevuta')return;
  const target=tables.fiscal_years.find(f=>+f.fiscal_year===Number((value||invoice.invoiceDate).slice(0,4)));
  const list=(tables.cost_categories||[]).filter(c=>c.fiscal_year_id===target?.id);
  const old=categories.find(c=>c.id===categoryId);
  const selected=list.find(c=>c.code===old?.code)||list.find(c=>c.id===suggestCategory(invoice,list));
  setCategoryId(selected?.id||'');setDeductibleVat('');
 }
 const options={vatConfirmed,annualAdjustment:transition?annualAdjustment:'',items:batch?items:null,service,direction,paymentDate,pendingReceipt:waiting,categoryId,principalId,receivedDate,registeredDate,deductibleVat,purchaseKind,assetDescription,assetPurchaseDate,assetRate,assetVatCategory};
 let plan=null,problem='';if(invoice){try{plan=planInvoice(invoice,options,tables,asOf);}catch(e){problem=e.message;}}
 const reset=()=>{generation.current++;setInvoice(null);setConfirmed(false);setError('');setFileName('');if(input.current)input.current.value='';};
 const edit=(key,value)=>{setConfirmed(false);setInvoice(old=>({...old,[key]:value}));};
 async function read(file){
  if(!file)return;const ticket=++generation.current;setReading(true);setError('');setSaved('');setConfirmed(false);verifyVat(false);adjust('');setInvoice(null);
  try{
   if(!file.size||file.size>8*1024*1024)throw Error('Scegli un documento fino a 8 MB.');
   const extension=file.name.toLowerCase().split('.').pop();let parsed;
   if(extension==='xml')parsed=parseInvoiceXML(await file.text());
   else{
    const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const prepared=await prepareDocument(file,btoa(binary),inspect,false);parsed=parseInvoiceText(prepared.document_text||'');
   }
   if(ticket!==generation.current)return;
   const paymentYear=(tables.fiscal_years||[]).find(y=>Number(y.fiscal_year)===Number((paymentDate||parsed.invoiceDate).slice(0,4)));
   const annualCategories=(tables.cost_categories||[]).filter(c=>c.fiscal_year_id===paymentYear?.id);
   const suggested=suggestCategory(parsed,annualCategories);
   const rows=parsed.lines.length?parsed.lines.map(l=>draftLine(l)):parsed.groups.map(g=>draftLine({...g,amount:g.base}));
   setItems(rows.length?rows:[draftLine()]);setService(parsed.invoiceDate);
   setCategoryId(suggested);setPurchaseKind(direction==='ricevuta'&&parsed.invoiceDate>='2027'&&rows.some(l=>l.category)?'asset':'expense');setAssetDescription((parsed.lines[0]?.description||'').slice(0,200));setAssetPurchaseDate(parsed.invoiceDate);setAssetRate('');setAssetVatCategory('altro');
   const suggestedCategory=annualCategories.find(c=>c.id===suggested);
   try{const vat=parsed.groups.reduce((sum,g)=>sum+cents(g.vat),0n);setDeductibleVat(suggestedCategory&&paymentYear?.status==='open'&&!priorPurchase(parsed,{direction,paymentDate})?money((vat*BigInt(Math.round(Number(suggestedCategory.vat_deductible_rate||0)*10000))+5000n)/10000n):'');}catch{setDeductibleVat('');}
   setPrincipalId((tables.principals||[]).find(p=>p.name.toLowerCase()===parsed.customer.name.toLowerCase())?.id||'');
   setReceivedDate(parsed.receivedDate||(direction==='ricevuta'&&parsed.invoiceDate.slice(0,4)<asOf.slice(0,4)?'':parsed.invoiceDate));setRegisteredDate(demoAssets?parsed.invoiceDate:asOf);setInvoice(parsed);setFileName(file.name);
  }catch(e){if(ticket===generation.current)setError(e.message);}finally{if(ticket===generation.current)setReading(false);}
 }
 function category(value){setCategoryId(value);setConfirmed(false);verifyVat(false);if(prior||closedReference){setDeductibleVat('');return;}const selected=categories.find(c=>c.id===value);try{const vat=(invoice?.groups||[]).reduce((sum,g)=>sum+cents(g.vat),0n);setDeductibleVat(money((vat*BigInt(Math.round(Number(selected?.vat_deductible_rate||0)*10000))+5000n)/10000n));}catch{setDeductibleVat('');}}
 async function save(e){e.preventDefault();if(!plan||!confirmed||reading||disabled||(prior&&!vatConfirmed))return;setReading(true);setError('');try{await onSave(batch?{...plan.payload,confirmed:true}:plan.payload);setPaymentDate('');verifyVat(false);adjust('');setSaved(batch?'Fattura registrata. Trovi i singoli beni in Ammortamenti.':plan.payload.purchase_kind==='asset'?'Fattura importata. Completa il bene in Ammortamenti.':`Fattura ${invoice.number} importata. Le registrazioni e i riepiloghi sono aggiornati.`);reset();}catch(e){setError(e.message);}finally{setReading(false);}}
 async function receive(e){
  e.preventDefault();
  if(reading||disabled||!receiving||!receiptDate)return;
  setReading(true);setError('');setSaved('');
  try{
   await onReceive(receiving.id,receiptDate);
   setSaved(`Incasso della fattura ${receiving.invoice_number} registrato.`);
   setReceiving(null);
  }catch(e){setError(e.message);}
  finally{setReading(false);}
 }
 const busy=reading||disabled;
 return <section className="card invoice-import"><h2>Carica fattura</h2><p className="caption">Seleziona un documento, controlla l’anteprima e conferma. Il file viene letto sul tuo dispositivo; il documento non viene conservato.</p>
  <div className="invoice-grid"><label>Tipo di fattura<select value={direction} disabled={busy} onChange={e=>{setDirection(e.target.value);setConfirmed(false);verifyVat(false);adjust('');setDeductibleVat('');}}><option value="ricevuta">Ricevuta</option><option value="emessa">Emessa</option></select></label><label>Data di pagamento / incasso (facoltativa)<input type="date" max={asOf} value={waiting?'':paymentDate} disabled={busy||waiting} onChange={e=>{paymentChanged(e.target.value);}}/></label></div>
  {direction==='emessa'&&<label className="check"><input type="checkbox" checked={pendingReceipt} disabled={busy} onChange={e=>{setPendingReceipt(e.target.checked);setConfirmed(false);}}/>In attesa di incasso</label>}
  <p className="caption">{waiting?'L’imponibile entrerà nel Fatturato quando registri l’incasso.':'Se la data è vuota, il gestionale usa la data di emissione.'}</p>
  <label>Fattura XML, PDF o immagine<input ref={input} type="file" accept=".xml,.pdf,.png,.jpg,.jpeg" disabled={busy} onChange={e=>read(e.target.files[0])}/></label>
  {reading&&<p role="status">{invoice?'Registrazione…':'Lettura del documento…'}</p>}{error&&<p role="alert" className="notice error">{error}</p>}{saved&&<p role="status" className="notice success">{saved}</p>}
  {invoice&&direction==='ricevuta'&&(closedReference||prior)&&<p className="notice info">Emissione {invoice.invoiceDate.split('-').reverse().join('/')} {invoice.dueDate&&' · Scadenza '+invoice.dueDate.split('-').reverse().join('/')}{!paymentDate&&closedReference&&' · Anno chiuso. Se hai pagato in un anno successivo, indica sopra la data effettiva del pagamento.'}</p>}
  {invoice&&<form onSubmit={save} onChangeCapture={e=>{if(!e.target.dataset.confirm){verifyVat(false);setConfirmed(false);}}}><h3>Anteprima · {fileName}</h3><p className="notice info">{invoice.source==='XML'?'Dati letti dall’XML: verifica categoria, date e trattamento IVA.':'Lettura assistita del documento: completa e controlla tutti i dati prima di confermare. Il 22% eventualmente proposto va verificato sulla fattura.'}</p>
   <div className="invoice-grid"><label>{direction==='ricevuta'?'Fornitore':'Cliente / mandante'}<input value={invoice[subjectKey].name} disabled={busy} onChange={e=>edit(subjectKey,{...invoice[subjectKey],name:e.target.value})}/></label><label>Partita IVA / codice fiscale<input value={invoice[subjectKey].taxId} disabled={busy} onChange={e=>edit(subjectKey,{...invoice[subjectKey],taxId:e.target.value})}/></label><label>Numero fattura<input value={invoice.number} disabled={busy} onChange={e=>edit('number',e.target.value)}/></label><label>Data di emissione<input type="date" max={asOf} value={invoice.invoiceDate} disabled={busy} onChange={e=>{edit('invoiceDate',e.target.value);setCategoryId('');}}/></label></div>
   {direction==='ricevuta'?<><label>Come registrare l’acquisto<select value={purchaseKind} disabled={busy} onChange={e=>{setPurchaseKind(e.target.value);setConfirmed(false);verifyVat(false);}}><option value="expense">Spesa ordinaria</option><option value="asset">Bene da ammortizzare / più beni</option></select></label>{purchaseKind==='asset'?<>{batch?<><div className="invoice-grid"><label>Data di acquisto<input type="date" required max={asOf} value={assetPurchaseDate} onChange={e=>{setAssetPurchaseDate(e.target.value);setConfirmed(false);}}/></label><label>Entrata in funzione · vuota se da attivare<input type="date" max={asOf} value={service} onChange={e=>{setService(e.target.value);setConfirmed(false);}}/></label></div>
   <InvoiceItems items={items} groups={invoice.groups} cats={categories} busy={busy} onChange={rows=>{setItems(rows);setConfirmed(false);}}/></>:<><div className="invoice-grid"><label>Descrizione del bene<input maxLength={200} value={assetDescription} disabled={busy} onChange={e=>{setAssetDescription(e.target.value);setConfirmed(false);}}/></label><label>Data acquisto del bene<input type="date" max={asOf} value={assetPurchaseDate} disabled={busy} onChange={e=>{setAssetPurchaseDate(e.target.value);setConfirmed(false);}}/></label><label>Coefficiente di ammortamento (%)<input inputMode="decimal" placeholder="Da confermare, es. 20" value={assetRate} disabled={busy} onChange={e=>{setAssetRate(e.target.value);setConfirmed(false);}}/></label><label>Categoria IVA del bene<select value={assetVatCategory} disabled={busy} onChange={e=>{setAssetVatCategory(e.target.value);setConfirmed(false);}}><option value="altro">Altra IVA</option><option value="auto">Auto</option></select></label></div><p className="caption">Per le fatture del 2026 verifica il trattamento nel regime forfettario.</p></>}</>:<label>Categoria della spesa<select value={categoryId} disabled={busy} onChange={e=>category(e.target.value)}><option value="">Seleziona la categoria</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}<div className="invoice-grid"><label>Data di ricezione<input type="date" max={asOf} value={receivedDate} disabled={busy} onChange={e=>{setReceivedDate(e.target.value);setConfirmed(false);}}/></label><label>Data di registrazione IVA<input type="date" max={asOf} value={registeredDate} disabled={busy} onChange={e=>{setRegisteredDate(e.target.value);setConfirmed(false);}}/></label></div>{!batch&&<><label>IVA effettivamente detraibile verificata (€)<input inputMode="decimal" value={deductibleVat} required={prior} placeholder={prior?"Inserisci l’importo verificato, anche 0":undefined} disabled={busy} onChange={e=>{setDeductibleVat(e.target.value);setConfirmed(false);}}/></label>{prior?<div className="notice info"><strong>Fattura di un esercizio precedente</strong>
    <p>Il costo sarà registrato nel {date.slice(0,4)}. Indica solo l’IVA detraibile nel mese di registrazione. La scadenza non conferma il pagamento.</p>
    {transition&&<label>Rettifica IVA annuale per il passaggio di regime (€ facoltativa)<input inputMode="decimal" value={annualAdjustment} disabled={busy} placeholder="Separata dal saldo mensile" onChange={e=>adjust(e.target.value)}/></label>}
   </div>:<p className="caption">La categoria propone la percentuale già configurata. Verifica che sia applicabile a tutte le voci della fattura. Nel 2026 non viene registrata IVA detraibile. L’IVA è attribuita al mese di registrazione, senza anticipazione automatica.</p>}</>}</>:<label>Mandante<select value={principalId} disabled={busy} onChange={e=>{setPrincipalId(e.target.value);setConfirmed(false);}}><option value="">Seleziona la mandante</option>{(tables.principals||[]).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
   {invoice.lines.length>0&&<details><summary>Voci del documento</summary><ul>{invoice.lines.map((l,i)=><li key={i}>{l.description} · {l.amount} € · IVA {l.rate}% {l.nature}</li>)}</ul></details>}
   <h3>Riepilogo IVA</h3>{invoice.groups.map((group,index)=><div className="invoice-grid invoice-vat-row" key={index}>{[['base','Imponibile / escluso (€)'],['vat','IVA (€)'],['rate','Aliquota (%)'],['nature','Natura (se senza IVA)']].map(([key,label])=><label key={key}>{label}<input value={group[key]} disabled={busy} onChange={e=>edit('groups',invoice.groups.map((g,i)=>i===index?{...g,[key]:e.target.value}:g))}/></label>)}</div>)}
   <button type="button" disabled={busy||invoice.groups.length>=30} onClick={()=>edit('groups',[...invoice.groups,{base:'',vat:'',rate:'22',nature:'',payability:'I'}])}><ActionIcon label="Aggiungi voce al riepilogo IVA"/>Aggiungi voce al riepilogo IVA</button>
   <label>Totale documento prima delle trattenute (€)<input inputMode="decimal" value={invoice.total} disabled={busy} onChange={e=>edit('total',e.target.value)}/></label>
   <h3>Destinazioni</h3>{problem?<p className="notice warning">{problem}</p>:<><ul>{plan.destinations.map(d=><li key={d}>{d}</li>)}</ul>{plan.assumedPayment&&<p className="notice info">Data di pagamento / incasso assunta uguale all’emissione: {invoice.invoiceDate}.</p>}{direction==='ricevuta'&&Number(date.slice(0,4))!==2026&&<p className="caption">Le stime annuali restano separate dalle spese effettive. Se le voci hanno trattamenti diversi, il prospetto fiscale può richiedere una verifica prima di mostrare il risultato.</p>}</>}
   {prior&&<label className="check"><input type="checkbox" data-confirm="vat" disabled={busy||!plan} checked={vatConfirmed} onChange={e=>{verifyVat(e.target.checked);setConfirmed(false);}}/>Confermo di aver verificato l’IVA detraibile del mese{transition?' e l’eventuale rettifica annuale':''}.</label>}
   <label className="check"><input type="checkbox" data-confirm="invoice" checked={confirmed} disabled={busy||!plan||(prior&&!vatConfirmed)} onChange={e=>setConfirmed(e.target.checked)}/>{batch?'Confermo i singoli beni, le quantità, la loro autonomia, le date, le percentuali, le deduzioni proposte, il trattamento IVA':'Confermo dati, date, trattamento IVA'} e che questi importi non siano già compresi nelle registrazioni manuali.</label>
   <div className="dialog-actions"><button type="button" disabled={busy} onClick={reset}>Annulla</button><button type="submit" className="primary" disabled={busy||!plan||!confirmed||(prior&&!vatConfirmed)}><ActionIcon label="Conferma importazione"/>Conferma importazione</button></div>
  </form>}
  <button type="button" disabled={busy} onClick={onRefresh}><ActionIcon label="Aggiorna dati"/>Aggiorna dati</button>
  <h3>Fatture in attesa di incasso</h3>
  {pendingInvoices.length===0?<p className="caption">Nessuna fattura in attesa.</p>:
   <div className="table-scroll"><table>
    <thead><tr><th>Fattura</th><th>Mandante</th><th>Emissione</th><th>Totale documento</th><th>Azioni</th></tr></thead>
    <tbody>{pendingInvoices.map(row=><tr key={row.id}>
     <td>{row.invoice_number}</td><td>{row.subject}</td><td>{row.invoice_date.split('-').reverse().join('/')}</td>
     <td>{new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'}).format(Number(row.total))}</td>
     <td><button className="operational-action" type="button" disabled={busy} onClick={()=>{setReceiving(row);setReceiptDate(asOf);setError('');}}><ActionIcon label="Incassata"/>Incassata</button></td>
    </tr>)}</tbody>
   </table></div>}
  {receiving&&<form className="form" onSubmit={receive}>
   <h3>Incasso fattura {receiving.invoice_number} · {receiving.subject}</h3>
   <label>Data di incasso<input type="date" required min={receiving.invoice_date} max={asOf} value={receiptDate} disabled={busy} onChange={e=>setReceiptDate(e.target.value)}/></label>
   <div className="dialog-actions">
    <button type="button" disabled={busy} onClick={()=>setReceiving(null)}>Annulla</button>
    <button type="submit" className="primary" disabled={busy||!receiptDate}><ActionIcon label="Registra incasso"/>Registra incasso</button>
   </div>
  </form>}
 </section>;
}
