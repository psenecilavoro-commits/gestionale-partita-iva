import React from 'react';
import {categories,euro} from './asset-book.js';
import {allocate,changeLine,draftLine} from './invoice-items.js';
import './invoice-items.css';

export default function InvoiceItems({items,groups,cats,onChange,busy}){
 let allocation;
 try{allocation=allocate(items,groups);}catch{} // Detailed validation appears above the confirmation.
 return <fieldset className="invoice-items" disabled={busy}>
 <legend>Beni e spese della fattura</legend>
 <p className="caption">Controlla quantità e imponibile di ogni riga. Tieni insieme i componenti di un unico bene. Le percentuali sono proposte da verificare.</p>
 {items.map((l,i)=>{
  const change=(k,v)=>onChange(items.map((x,j)=>i===j?changeLine(x,k,v,cats):x));
  const field=(k,label,props={})=><label>{label}<input value={l[k]} onChange={e=>change(k,e.target.value)} {...props}/></label>;
  const pct=(k,label)=>field(k,label,{type:'number',step:'0.0001',min:0,max:100,required:true});
  const row=allocation?.rows[i],expense=l.category==='Spesa ordinaria',full=row?.parts.filter(p=>p.immediate).length;
  return <section key={i}>
   <header><strong>Riga {i+1}</strong>{row&&<span>{row.parts.length} × {row.unit} · {expense?'Spesa ordinaria':full===row.parts.length?'Deduzione integrale':full?'Trattamento per unità':'Ammortamento'}</span>}
   <button type="button" disabled={items.length===1} onClick={()=>onChange(items.filter((_,j)=>i!==j))}>Rimuovi</button></header>
   <div className="item-fields">
   {field('description','Descrizione',{maxLength:200,required:true})}
   <label>Categoria<select required value={l.category} onChange={e=>change('category',e.target.value)}><option value="">Seleziona</option>{[...Object.keys(categories),'Spesa ordinaria'].map(c=><option key={c}>{c}</option>)}</select></label>
   {field('quantity','Quantità',{type:'number',min:0.000001,step:'any',required:true})}
   {field('amount','Imponibile riga (€)',{inputMode:'decimal',required:true})}
   <label>IVA<select value={Number(l.rate)+'|'+l.nature} onChange={e=>{const [rate,nature]=e.target.value.split('|');onChange(items.map((x,j)=>j===i?{...l,rate,nature}:x))}}>
   {[...new Set(groups.map(g=>Number(g.rate)+'|'+(g.nature||'')))].map(k=><option key={k} value={k}>{k.replace('|','% ')}</option>)}</select></label>
   {pct('creditPct','IVA detraibile (%)')}
   {expense?<label>Tipo di spesa<select required value={l.expenseId} onChange={e=>change('expenseId',e.target.value)}><option value="">Seleziona</option>{cats.filter(c=>!['pc','telefono_tablet','penale_km'].includes(c.code)&&c.active!==false).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>:<>
   {pct('share','Deducibilità (%)')}
   <label>Trattamento<select value={l.method} onChange={e=>change('method',e.target.value)}><option value="auto">Integrale se ammesso</option><option value="plan">Ammortamento</option></select></label>
   {row&&full<row.parts.length&&pct('coefficient','Coefficiente (%)')}
   {l.category==='Autovettura'&&field('plate','Targa',{required:true})}
   {Number(l.quantity)!==1&&<label className="check"><input type="checkbox" checked={l.together} onChange={e=>change('together',e.target.checked)}/>Bene unico</label>}</>}
   </div>
  </section>;
 })}
 <div className="item-foot"><button type="button" onClick={()=>onChange([...items,draftLine(groups.length===1?{rate:groups[0].rate,nature:groups[0].nature}:undefined)])}>+ Aggiungi riga</button>
 {allocation&&<strong>IVA detraibile complessiva · {euro(allocation.credit)}</strong>}</div>
 </fieldset>;
}
