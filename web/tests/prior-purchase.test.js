import test from 'node:test';
import assert from 'node:assert/strict';
import {planInvoice} from '../src/invoice-import.js';
const bill={invoiceDate:'2026-12-10',number:'TEST',supplier:{name:'Demo'},total:'672.23',groups:[{base:'510.56',vat:'112.32',rate:'22'},{base:'49.35',vat:'0',rate:'0',nature:'N1'}]};
const db={fiscal_years:[{id:'prev',fiscal_year:2026,status:'closed'},{id:'curr',fiscal_year:2027,status:'open'}],vehicles:[{id:'car'}],cost_categories:[{id:'lease',code:'rate_auto',name:'Auto',fiscal_year_id:'curr'}]};
const opts={direction:'ricevuta',purchaseKind:'expense',paymentDate:'2027-01-04',receivedDate:'2026-12-11',registeredDate:'2027-01-05',categoryId:'lease',deductibleVat:'0',vatConfirmed:true};
const plan=(patch={},data=db)=>planInvoice(bill,{...opts,...patch},data,'2027-01-06').payload;
test('Esercizio di emissione chiuso, data pagamento esplicita e IVA confermata',()=>{
 const p=plan();assert.equal(p.document_year_id,'prev');assert.equal(p.economic_year_id,'curr');assert.equal(p.vat_year_id,'curr');
 assert.equal(p.payment_date,opts.paymentDate);assert.equal(p.invoice_date,bill.invoiceDate);assert.equal(p.deductible_vat,'0.00');assert.equal(p.vat_confirmed,true);
 assert.equal(p.purchase_kind,'prior_expense');assert.equal(p.vehicle_id,'car');assert.equal(p.total,'672.23');assert.equal(p.groups.length,2);
 assert.equal(plan({vatConfirmed:false}).vat_confirmed,false);
 assert.equal(plan({deductibleVat:'112,32'}).deductible_vat,'112.32');
 assert.equal(plan({annualAdjustment:'2,35'}).annual_adjustment,'2.35');
});
test('Nessuna scrittura negli anni chiusi e nessuna doppia detrazione',()=>{
 for(const patch of [{paymentDate:''},{registeredDate:'2026-12-31'},{registeredDate:'2027-02-01'},{paymentDate:'2026-12-20'},{direction:'emessa'},{purchaseKind:'asset'},{deductibleVat:''},{deductibleVat:'112.33'},{receivedDate:''},{deductibleVat:'101',annualAdjustment:'12'}])assert.throws(()=>plan(patch));
 assert.throws(()=>plan({},{...db,fiscal_years:db.fiscal_years.map(x=>({...x,status:'closed'}))}),/chiuso/);
 assert.throws(()=>plan({},{...db,invoice_imports:[{document_key:plan().document_key}]}),/già stata importata/);
});
