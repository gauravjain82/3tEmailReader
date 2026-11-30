const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),os=require('os');
const {processText,processPdf}=require('../src/services/invoiceProcessingService');
const {processMessage}=require('../src/gmail/processMessage');
const {openStore}=require('../src/storage/store');
const item='1\nI83539A1000-C SUZUKI\nK10C TENSIONER -\n17540M81R10\n87089900 2 Ea 10.00 20.00 0.00 0.00 20.00 9 1.80 9 1.80 0 0.00';
function fixture(){return `This Document is Digitally Signed
TAX INVOICE
ORIGINAL FOR RECIPIENT
GATES UNITTA INDIA COMPANY PRIVATE LIMITED Phone +91-44-00000000
State HARYANA State Code 06 GSTN NO 06AABCG7107J1ZQ
Invoice No. M000000001 Invoice Date 30-NOV-26 PAN NO AABCG7107J
Details of Receiver (Billed to) Details of Consignee (Shipped to) Invoice Details
Name EXAMPLE BUYER
ENGINE PLANT Name EXAMPLE BUYER
ENGINE PLANT Party Order No 1421543
Vendor Id Customer Code 11370 Vendor Code Party PAN No AAACM0829Q
GSTIN/UNIQID 06AAACM0829Q1Z
8 Transaction ID GSTIN/UNIQID 06AAACM0829Q1Z8
S.No. Description of Goods/
Services
HSN/
SAC Qty. Unit
Rate Basic Value Freight Other Charges Discount Taxable value CGST SGST IGST
Rate Amt. Rate Amt. Rate Amt.
${item}
Other Charges 0.00
Total 2 20.00 0.00 20.00 1.80 1.80 0.00
TCS under Section 206C (1H) of Income Tax Act : 0.000%
INR. 0.000
Total Invoice Value (In figure) : INR. 23.60
Total Invoice Value (In Words) : INR. Twenty three and paise sixty Only
${'abcdef0123456789'.repeat(4)}
-- 1 of 1 --`;}

test('Gates fields use customer part, billed-to GSTIN and named-month invoice date',()=>{
  for(const text of [fixture(),fixture().replace('10.00 20.00','10.0\n0 20.00'),fixture().replace('06AAACM0829Q1Z\n8','06AAACM0829Q1Z8'),fixture().replace('30-NOV-26','30-NOV-2026')]){
    const doc=processText(text);assert.equal(doc.parserName,'gates');assert.equal(doc.validation.status,'VALIDATED',JSON.stringify(doc.validation.issues));assert.equal(doc.invoiceNumber,'M000000001');assert.equal(doc.invoiceDate,'2026-11-30');assert.equal(doc.buyerName,'EXAMPLE BUYER ENGINE PLANT');assert.equal(doc.buyerGstin,'06AAACM0829Q1Z8');assert.equal(doc.purchaseOrderNumber,'1421543');assert.equal(doc.vendorCode,null);assert.equal(doc.lineItems.length,1);assert.equal(doc.lineItems[0].partNumber,'17540M81R10');assert.equal(doc.lineItems[0].materialCode,'I83539A1000-C');assert.equal(doc.lineItems[0].quantity,'2.000000');assert.equal(doc.lineItems[0].unitPrice,'10.000000');assert.equal(doc.totalAmount,'23.60');assert.equal(doc.irn,null);assert.equal(doc.ewayBillNumber,null);
  }
});
test('Gates original, transporter and office copies count once, including without page markers',()=>{
  for(const separator of ['\f','\n']){const original=fixture().replace('-- 1 of 1 --',''),text=[original,original.replace('ORIGINAL FOR RECIPIENT','DUPLICATE FOR TRANSPORTER'),original.replace('ORIGINAL FOR RECIPIENT','COPY FOR OFFICE USE')].join(separator),doc=processText(text);assert.equal(doc.validation.status,'VALIDATED');assert.equal(doc.lineItems.length,1);assert.equal(doc.lineItems[0].quantity,'2.000000');assert.equal(doc.totalAmount,'23.60');}
});
test('Gates copies must agree on invoice identity, dates, parties and item values',()=>{
  for(const [from,to] of [['M000000001','M000000002'],['30-NOV-26','29-NOV-26'],['17540M81R10','17540M52T10'],['20.00 0.00 0.00','25.00 0.00 0.00'],['EXAMPLE BUYER','OTHER BUYER'],['06AAACM0829Q1Z\n8','06AAACM0829Q4Z5']]){const doc=processText(fixture()+'\n'+fixture().replace(from,to));assert.equal(doc.validation.status,'NEEDS_REVIEW');assert.deepEqual(doc.lineItems,[]);if(from==='M000000001')assert.equal(doc.invoiceNumber,null);}
});
test('Gates incomplete tables, extra rows, additional charges and malformed rate wraps require review',()=>{
  const bad=[fixture().replace(item,item+'\n'+item.replace(/^1\n/,'2\n')),fixture().replace('Other Charges 0.00','Other Charges 1.00'),fixture().replace('20.00 0.00 0.00 20.00','20.00 1.00 0.00 20.00'),fixture().replace('10.00 20.00','10.0\n01 20.00'),fixture().replace('Total 2 ','Total 3 '),fixture().replace('17540M81R10','UNKNOWN'),fixture().replace('Rate Amt. Rate Amt. Rate Amt.','Different table')];
  for(const text of bad){const doc=processText(text);assert.equal(doc.validation.status,'NEEDS_REVIEW');assert.deepEqual(doc.lineItems,[]);}
  const mixed=processText(fixture()+'\fTAX INVOICE\nOTHER SUPPLIER\nInvoice No. X10001');assert.equal(mixed.validation.status,'NEEDS_REVIEW');assert.deepEqual(mixed.lineItems,[]);
});
test('Gates quantity/rate, tax and grand totals retain ordinary financial validation',()=>{
  for(const [from,to] of [['10.00 20.00','11.00 20.00'],['9 1.80','8 1.80'],['INR. 23.60','INR. 25.60'],['30-NOV-26','31-NOV-26'],['06AABCG7107J1ZQ','06AABCG7107J1ZA']])assert.equal(processText(fixture().replace(from,to)).validation.status,'NEEDS_REVIEW');
});
test('Gates references require labels and conflicting references across copies require review',()=>{
  const irn='0123456789abcdef'.repeat(4),text=fixture().replace('Total Invoice Value (In Words)',`IRN: ${irn}\nE-way Bill No: 123456789012\nTotal Invoice Value (In Words)`),doc=processText(text);assert.equal(doc.irn,irn);assert.equal(doc.ewayBillNumber,'123456789012');assert.equal(doc.validation.status,'VALIDATED');const conflict=processText(text+'\n'+text.replace('123456789012','123456789013'));assert.equal(conflict.ewayBillNumber,null);assert.equal(conflict.validation.status,'NEEDS_REVIEW');
});

test('Gates standalone printed IRN is accepted only at its known template position',()=>{
  const irn='0123456789abcdef'.repeat(4),terms='The Gates standard terms and conditions of sale can be viewed on the Gates external website at: http://www.gates.com/termsofsale';
  const make=value=>fixture().replace('abcdef0123456789'.repeat(4),terms+'\n'+value);
  for(const value of [irn,irn.toUpperCase()]){const doc=processText(make(value));assert.equal(doc.irn,irn);assert.deepEqual(doc.irnCandidates,[irn]);assert.equal(doc.validation.status,'VALIDATED');}
  for(const value of [irn.slice(1),irn+'0',irn.slice(0,63)+'g',irn.slice(0,32)+'\n'+irn.slice(32)])assert.equal(processText(make(value)).irn,null);
  assert.equal(processText(fixture()).irn,null);
  assert.equal(processText(make(irn).replace('http://www.gates.com/termsofsale','http://example.com/termsofsale')).irn,null);
  assert.equal(processText('TAX INVOICE\nInvoice No. OTHER001\n'+terms+'\n'+irn).irn,null);
  const conflict=processText(make(irn)+'\n'+make('a'.repeat(64)));assert.equal(conflict.irn,null);assert.equal(conflict.irnCandidates.length,2);assert.ok(conflict.validation.issues.some(issue=>issue.field==='irn'));
  const labeledConflict=processText(make(irn).replace('Total Invoice Value (In Words)','IRN: '+'a'.repeat(64)+'\nTotal Invoice Value (In Words)'));assert.equal(labeledConflict.irn,null);assert.equal(labeledConflict.irnCandidates.length,2);
});

test('Gates belt invoices accept numeric material codes, hyphenated customer parts and descriptions without a separator dash',()=>{
  for(const part of ['95141-66R00','95141M55R30']){const belt=item.replace('I83539A1000-C SUZUKI\nK10C TENSIONER -\n17540M81R10','8169-040709 4PK709\nMVB-SF <EBM> SUZUKI\n'+part).replace('87089900','40103590');const doc=processText(fixture().replace(item,belt));assert.equal(doc.validation.status,'VALIDATED',JSON.stringify(doc.validation.issues));assert.equal(doc.lineItems[0].partNumber,part);assert.equal(doc.lineItems[0].materialCode,'8169-040709');assert.equal(doc.lineItems[0].description,'4PK709 MVB-SF <EBM> SUZUKI');}
  const extra=processText(fixture().replace('K10C TENSIONER -','K10C TENSIONER 95141-66R00 -'));assert.equal(extra.validation.status,'NEEDS_REVIEW');assert.deepEqual(extra.lineItems,[]);
});
test('Gates IGST belt layout keeps billed-to GSTIN distinct from shipped-to GSTIN',()=>{
  const belt=item.replace('I83539A1000-C SUZUKI\nK10C TENSIONER -\n17540M81R10','8169-040709 4PK709\nMVB-SF <EBM> SUZUKI\n95141M55R30').replace('87089900','40103590').replace('9 1.80 9 1.80 0 0.00','0 0.00 0 0.00 18 3.60');const text=fixture().replace(item,belt).replace('06AAACM0829Q1Z\n8','29AAACM0829Q2Z\nZ').replace('GSTIN/UNIQID 06AAACM0829Q1Z8','GSTIN/UNIQID 29AAACT5415B1ZO').replace('Total 2 20.00 0.00 20.00 1.80 1.80 0.00','Total 2 20.00 0.00 20.00 0.00 0.00 3.60'),doc=processText(text);assert.equal(doc.validation.status,'VALIDATED',JSON.stringify(doc.validation.issues));assert.equal(doc.buyerGstin,'29AAACM0829Q2ZZ');assert.equal(doc.cgst,'0.00');assert.equal(doc.sgst,'0.00');assert.equal(doc.igst,'3.60');assert.equal(doc.lineItems[0].igstRate,'18.00');
});

test('all 19 Gates attachments from Bhaskar email parse and validate, including all four formerly reviewed PDFs',async t=>{
  const root=path.resolve(__dirname,'../data/gates-email-review/pdfs');if(!fs.existsSync(root))return t.skip('Downloaded Bhaskar email PDFs unavailable');const files=fs.readdirSync(root).filter(name=>/^M0626577\d+\.pdf$/i.test(name));if(files.length!==19)return t.skip('Complete 19-attachment email sample unavailable');
  const formerlyReviewed={M062657756:['95141M55R30','50.000000','6182.00','1112.76'],M062657757:['95141M55R30','50.000000','6182.00','1112.76'],M062657761:['95141-66R00','400.000000','48424.00','0.00'],M062657762:['95141-66R00','400.000000','48424.00','0.00']};
  for(const file of files){const name=path.basename(file,'.pdf'),doc=await processPdf(path.join(root,file));assert.equal(doc.parserName,'gates');assert.equal(doc.invoiceNumber,name);assert.equal(doc.invoiceDate,'2026-11-30');assert.equal(doc.validation.status,'VALIDATED',file+' '+JSON.stringify(doc.validation.issues));assert.equal(doc.lineItems.length,1);assert.match(doc.irn,/^[a-f0-9]{64}$/);assert.equal(doc.irnCandidates.length,1);if(formerlyReviewed[name]){const [part,quantity,taxable,igst]=formerlyReviewed[name];assert.equal(doc.lineItems[0].partNumber,part);assert.equal(doc.lineItems[0].quantity,quantity);assert.equal(doc.taxableAmount,taxable);assert.equal(doc.igst,igst);}}
});

const samples=[['M062657772','17540M81R10','264.000000','827.140000','218364.96','19652.85','257670.66'],['M062657771','17540M52T10','80.000000','1005.350000','80428.00','7238.52','94905.04']];
test('both supplied Gates PDFs reconcile their printed parts, quantities, wrapped prices and totals',async t=>{
  let count=0;for(const [name,part,quantity,rate,taxable,tax,total] of samples){const file=path.join('C:/Users/DELL/Downloads',name+'.pdf');if(!fs.existsSync(file))continue;count++;const doc=await processPdf(file);assert.equal(doc.parserName,'gates');assert.equal(doc.validation.status,'VALIDATED',JSON.stringify(doc.validation.issues));assert.equal(doc.invoiceNumber,name);assert.equal(doc.invoiceDate,'2026-11-30');assert.equal(doc.lineItems.length,1);assert.equal(doc.lineItems[0].partNumber,part);assert.equal(doc.lineItems[0].quantity,quantity);assert.equal(doc.lineItems[0].unitPrice,rate);assert.equal(doc.taxableAmount,taxable);assert.equal(doc.cgst,tax);assert.equal(doc.sgst,tax);assert.equal(doc.totalAmount,total);assert.equal(doc.ewayBillNumber,null);}
  if(!count)t.skip('Supplied Gates PDF samples unavailable');
});
test('Gmail pipeline exports one row per Gates invoice and retries without duplicating the three copies',async t=>{
  const files=samples.map(([name])=>path.join('C:/Users/DELL/Downloads',name+'.pdf'));if(files.some(file=>!fs.existsSync(file)))return t.skip('Supplied Gates PDF samples unavailable');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gates-gmail-')),store=openStore(root);t.after(()=>{store.close();assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gates-gmail-'));fs.rmSync(root,{recursive:true,force:true});});
  const message={internalDate:String(Date.parse('2026-11-30T05:00:00Z')),payload:{headers:[{name:'From',value:'gates@example.com'},{name:'Subject',value:'Gates invoices'}],parts:files.map((file,i)=>({partId:String(i+1),filename:path.basename(file),mimeType:'application/pdf',body:{data:fs.readFileSync(file).toString('base64url')}}))}};
  const api={users:{messages:{get:async()=>({data:message})}}},options={allowedSenders:['gates@example.com']};assert.equal((await processMessage(api,'gates-test',store,root,options)).failed,false);assert.equal((await processMessage(api,'gates-test',store,root,options)).failed,false);
  const rows=store.db.prepare('SELECT * FROM invoices').all();assert.equal(rows.length,2);assert.ok(rows.every(row=>row.validation_status==='VALIDATED'));const csv=fs.readFileSync(path.join(root,'invoices.csv'),'utf8');assert.match(csv,/M062657772,2026-11-30,17540M81R10,264,218364.96/);assert.match(csv,/M062657771,2026-11-30,17540M52T10,80,80428.00/);assert.equal(csv.trim().split('\r\n').length,3);
});

test('Gmail replay replaces previous blank Gates exports with validated PDF data and preserves old attachment history',async t=>{
  const files=samples.map(([name])=>path.join('C:/Users/DELL/Downloads',name+'.pdf'));if(files.some(file=>!fs.existsSync(file)))return t.skip('Supplied Gates PDF samples unavailable');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gates-recovery-')),store=openStore(root);t.after(()=>{store.close();assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gates-recovery-'));fs.rmSync(root,{recursive:true,force:true});});
  for(const [name] of samples)store.save({gmail_id:'old-'+name,attachment_key:'part-1',filename:name+'.pdf',subject:'Previous blank export'},processText('TAX INVOICE\nInvoice No. '+name));
  const message={payload:{headers:[{name:'From',value:'gates@example.com'},{name:'Subject',value:'Invoices -30-11-2026'}],parts:files.map((file,index)=>({partId:String(index+1),filename:path.basename(file),mimeType:'application/pdf',body:{data:fs.readFileSync(file).toString('base64url')}}))}},api={users:{messages:{get:async()=>({data:message})}}};
  const outcome=await processMessage(api,'replayed-gates',store,root,{allowedSenders:['gates@example.com'],reprocessCompleted:true});assert.equal(outcome.failed,false);assert.equal(outcome.duplicates,0);assert.equal(store.db.prepare('SELECT count(*) n FROM invoices WHERE duplicate_of IS NULL').get().n,2);assert.equal(store.db.prepare('SELECT count(*) n FROM invoices WHERE duplicate_of IS NOT NULL').get().n,2);
  const csv=fs.readFileSync(path.join(root,'invoices.csv'),'utf8');assert.match(csv,/M062657772,2026-11-30,17540M81R10,264,218364.96,[a-f0-9]{64},Invoices -30-11-2026,/);assert.match(csv,/M062657771,2026-11-30,17540M52T10,80,80428.00,[a-f0-9]{64},Invoices -30-11-2026,/);assert.equal(csv.trim().split('\r\n').length,3);assert.deepEqual(store.db.pragma('foreign_key_check'),[]);
});
