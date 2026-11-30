const {genericInvoiceParser,first}=require('./genericInvoiceParser');
const {decimal}=require('../decimal');
const customerPart='\\d{5}(?:M[A-Z0-9]+(?:-\\d{3})?|-[A-Z0-9]+)';
function gatesDate(value){
  const m=value?.match(/^(\d{2})-([A-Z]{3})-(\d{4}|\d{2})$/i);if(!m)return null;
  const month=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'].indexOf(m[2].toUpperCase())+1;
  return month?`${m[3].length===2?'20'+m[3]:m[3]}-${String(month).padStart(2,'0')}-${m[1]}`:null;
}
function parsePage(text){
  const doc=genericInvoiceParser(text);
  const header=text.match(/Invoice No\.[ \t]+([A-Z0-9/-]+)[ \t]+Invoice Date[ \t]+(\d{2}-[A-Z]{3}-(?:\d{4}|\d{2}))\b/i);
  doc.invoiceNumber=header?.[1]||null;doc.rawInvoiceDate=header?.[2]||null;doc.invoiceDate=gatesDate(doc.rawInvoiceDate);
  doc.sellerName=first(text,/^(GATES UNITTA INDIA COMPANY PRIVATE LIMITED)\b/mi);
  doc.sellerGstin=first(text.split(/Details of Receiver/i)[0],/\bGSTN NO\s+([A-Z0-9]{15})\b/i);
  const receiver=text.split(/Details of Receiver \(Billed to\)/i)[1]||'';
  doc.buyerName=first(receiver,/\bName\s+([\s\S]*?)(?=\s+Name\b|\s+Party Order No\b|\s+Vendor Id\b)/i)?.replace(/\s+/g,' ').trim()||null;
  const buyer=receiver.match(/GSTIN\/UNIQID\s+(\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z)\s*([A-Z0-9])\b/i);
  doc.buyerGstin=buyer?buyer[1]+buyer[2]:null;
  doc.gstins=[...new Set([...doc.gstins,doc.sellerGstin,doc.buyerGstin].filter(Boolean))];
  doc.purchaseOrderNumber=first(receiver,/Party Order No\s+([A-Z0-9/-]+)\b/i);
  doc.vendorCode=first(receiver,/Vendor Code[ \t:]+(?!Party\b)([A-Z0-9-]*\d[A-Z0-9-]*)\b/i);
  const money='(\\d[\\d,]*\\.\\d{2})',number='(\\d[\\d,]*(?:\\.\\d+)?)';
  const summary=text.match(new RegExp('(?:^|\\n)Total[ \\t]+'+number+'\\s+'+[money,money,money,money,money,money].join('\\s+')+'[ \\t]*(?=\\n|$)','i'));
  doc.taxableAmount=decimal(summary?.[4]);doc.cgst=decimal(summary?.[5]);doc.sgst=decimal(summary?.[6]);doc.igst=decimal(summary?.[7]);
  doc.totalAmount=decimal(first(text,/Total Invoice Value \(In figure\)\s*:\s*INR\.?\s*([\d,]+\.\d{2})\b/i));
  const body=text.match(/Rate Amt\. Rate Amt\. Rate Amt\.[ \t]*\n([\s\S]*?)\nOther Charges\s+([\d,.]+)[ \t]*(?=\n|$)/i);
  // Join only the two decimal digits of the rate in its known column. Never
  // merge arbitrary numeric lines (quantities and taxable values follow it).
  const rate='(\\d[\\d,]*\\.(?:\\d{2}|\\d[ \\t]*\\n[ \\t]*\\d))';
  const pattern=new RegExp('^\\s*(\\d{1,4})[ \\t]*\\n([\\s\\S]*?)\\n(\\d{4,8})[ \\t]+'+number+'[ \\t]+([A-Z]{1,8})[ \\t]+'+rate+'\\s+'+[money,money,money,money,number,money,number,money,number,money].join('\\s+')+'\\s*$','i');
  const row=body?.[1].match(pattern);
  const identity=row?.[2].match(new RegExp('^([\\s\\S]+?)(?:\\s+-\\s*|\\s+)('+customerPart+')\\s*$','i'));
  doc.lineItems=[];
  // This template's supported single-row layout has no extra charges or
  // discount. Reject extra rows/columns rather than skipping them silently.
  if(row&&identity&&Number(row[1])>0&&(row[2].match(new RegExp('\\b'+customerPart+'\\b','gi'))||[]).length===1&&!row[2].split('\n').some(line=>/^\s*\d+\s*$/.test(line))&&summary&&decimal(body[2])==='0.00'&&decimal(row[8])==='0.00'&&decimal(row[9])==='0.00'&&decimal(summary[3])==='0.00'&&decimal(summary[2])===decimal(row[7])&&decimal(row[7])===decimal(row[10])&&decimal(row[4],6)===decimal(summary[1],6)){
    const description=identity[1].replace(/\s+/g,' ').trim(),material=description.match(/^([A-Z0-9]+-[A-Z0-9]+)\s+(.+)$/i);
    doc.lineItems.push({lineNumber:Number(row[1]),materialCode:material?.[1]||null,description:material?.[2]||description,partNumber:identity[2],hsnSac:row[3],quantity:decimal(row[4],6),unit:row[5],unitPrice:decimal(row[6].replace(/\s/g,''),6),taxableAmount:decimal(row[10]),cgstRate:decimal(row[11]),cgst:decimal(row[12]),sgstRate:decimal(row[13]),sgst:decimal(row[14]),igstRate:decimal(row[15]),igst:decimal(row[16])});
  }
  doc.partNumbers=doc.lineItems.map(item=>item.partNumber);
  doc.evidence=['Gates Unitta labeled invoice/receiver fields and single-item tax table extracted','Customer part kept separate from Gates material code; wrapped unit-price decimals joined only inside the rate column'];
  // In this Gates layout the printed IRN has no label. PDF text extraction
  // places it immediately after the standard terms URL, despite its visual
  // position beside the QR code. Keep this exception inside the vendor parser.
  const printedIrns=[...text.matchAll(/The Gates standard terms and conditions of sale can be viewed on the Gates external website at:[ \t]*https?:\/\/(?:www\.)?gates\.com\/termsofsale[ \t]*\r?\n[ \t]*([a-f0-9]{64})[ \t]*(?=\r?\n|$)/gi)];
  if(printedIrns.length){doc.irnCandidates=[...new Set([...doc.irnCandidates,...printedIrns.map(match=>match[1].toLowerCase())])];doc.irn=doc.irnCandidates.length===1?doc.irnCandidates[0]:null;doc.evidence.push('Printed Gates IRN extracted from its known standalone position after the standard terms URL in the PDF text');}
  if(!doc.lineItems.length)doc.evidence.push('Unsupported or ambiguous Gates item table/charges/quantity requires review');
  return doc;
}
function gatesInvoiceParser(text){
  const sections=text.split(/\f|--\s*\d+\s+of\s+\d+\s*--/i).flatMap(page=>page.split(/(?=TAX INVOICE\b)/i));
  const invoicePages=sections.filter(page=>/TAX INVOICE\b/i.test(page)),pages=invoicePages.filter(page=>/GATES UNITTA INDIA COMPANY PRIVATE LIMITED/i.test(page));
  const docs=pages.map(parsePage),doc=docs[0]||parsePage(text);
  if(invoicePages.length!==pages.length){doc.lineItems=[];doc.partNumbers=[];doc.evidence.push('Unsupported mixed-supplier invoice PDF requires review');}
  if(docs.length>1){
    const fields=['invoiceNumber','invoiceDate','sellerName','sellerGstin','buyerName','buyerGstin','purchaseOrderNumber','vendorCode','taxableAmount','cgst','sgst','igst','totalAmount','lineItems'];
    if(docs.some(other=>fields.some(field=>JSON.stringify(other[field])!==JSON.stringify(doc[field])))){
      if(docs.some(other=>other.invoiceNumber!==doc.invoiceNumber))doc.invoiceNumber=null;
      doc.lineItems=[];doc.partNumbers=[];doc.evidence.push('Conflicting Gates copies or unsupported invoice continuation requires review');
    }
    for(const [list,key] of [['irnCandidates','irn'],['ewayBillCandidates','ewayBillNumber']]){doc[list]=[...new Set(docs.flatMap(other=>other[list]))];doc[key]=doc[list].length===1?doc[list][0]:null;}
  }
  return doc;
}
module.exports={gatesInvoiceParser};
