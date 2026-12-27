import test from 'node:test';
import assert from 'node:assert/strict';
import {DOMParser} from '@xmldom/xmldom';
import {parseInvoiceXML,parseInvoiceText,planInvoice} from '../src/invoice-import.js';
import {allocate,draftLine} from '../src/invoice-items.js';
const date='2027-01-15',id='11111111-1111-4111-8111-111111111111',expenseId='22222222-2222-4222-8222-222222222222';
const tables={fiscal_years:[{id,fiscal_year:2027,status:'open',asset_revision:0}],cost_categories:[{id:expenseId,fiscal_year_id:id,code:'gestionale'}]};
const xml='<FatturaElettronica><CedentePrestatore><Denominazione>Test</Denominazione></CedentePrestatore><CessionarioCommittente/><FatturaElettronicaBody><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Numero>T-1</Numero><Data>'+date+'</Data></DatiGeneraliDocumento>'+[['Monitor',2,800],['Notebook',1,900],['Servizio',1,100]].map(([name,n,total])=>'<DettaglioLinee><Descrizione>'+name+'</Descrizione><Quantita>'+n+'.00</Quantita><PrezzoTotale>'+total+'.00000000</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee>').join('')+'<DatiRiepilogo><ImponibileImporto>1800</ImponibileImporto><Imposta>396</Imposta><AliquotaIVA>22</AliquotaIVA></DatiRiepilogo></FatturaElettronicaBody></FatturaElettronica>';
const invoice=parseInvoiceXML(xml,DOMParser);
const items=invoice.lines.map(draftLine);
Object.assign(items[2],{category:'Spesa ordinaria',expenseId});
const plan=()=>planInvoice(invoice,{direction:'ricevuta',purchaseKind:'asset',items,registeredDate:date,service:date},tables,date).payload;
test('XML · due monitor, un portatile e una spesa, un solo totale IVA',()=>{
 const p=plan();assert.equal(p.items.length,4);assert.deepEqual(p.items.map(x=>x.cost),['400.00','400.00','900.00','100.00']);
 assert.deepEqual(p.items.map(x=>x.immediate),[true,true,false,false]);assert.equal(p.deductible_vat,'396.00');assert.equal(p.confirmed,undefined);
 assert.equal(p.items[2].rate,20);assert.equal(p.items[3].expenseId,expenseId);
});
test('Soglia con IVA indetraibile, aggregazione manuale e controllo somme',()=>{
 const lines=[draftLine({description:'Monitor',quantity:2,amount:'1032.92'})],groups=[{base:'1032.92',vat:'227.24',rate:22}];
 const parts=()=>allocate(lines,groups).rows[0].parts;
 assert.ok(parts().every(p=>p.immediate));lines[0].creditPct=90;assert.ok(parts().every(p=>!p.immediate));
 lines[0].together=true;assert.equal(parts().length,1);lines[0].amount='900';assert.throws(parts,/somma/);
});
test('Lettura prudente delle righe PDF e arrotondamenti',()=>{
 const l=parseInvoiceText('Monitor 3 pz 100,00 300,00 22%\nDato incompleto 25,00').lines;
 assert.equal(l.length,1);assert.equal(l[0].quantity,'3');
 const {rows}=allocate([draftLine({...l[0],amount:'100.00'})],[{base:'100',vat:'22',rate:22}]);
 for(const [k,total] of [['gross',12200],['credit',2200]])assert.equal(rows[0].parts.reduce((s,p)=>s+Math.round(p[k]*100),0),total);
});
