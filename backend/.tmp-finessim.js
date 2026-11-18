const { jsPDF } = require('C:/Users/PatrickMugabo/Documents/hope haven school library management/frontend/node_modules/jspdf');
function buildPdfMock(columns, rows, landscape) {
  const doc = landscape ? new jsPDF({orientation:'landscape',unit:'mm',format:'a4'}) : new jsPDF({unit:'mm',format:'a4'});
  const width = doc.internal.pageSize.getWidth();
  const usable = width - 28;
  const widths = columns.map(c => c.width ? c.width : (usable/columns.length));
  const totalW = widths.reduce((a,b)=>a+b,0);
  const scale = usable/totalW;
  const finalWidths = widths.map(w=>w*scale);
  console.log('page size',width,doc.internal.pageSize.getHeight(),'usable',usable,'scale',scale);
  console.log('finalWidths',finalWidths.map(n=>+n.toFixed(1)));
  let y=30;
  const bottomLimit = doc.internal.pageSize.getHeight()-14;
  const headerH=8;
  const drawHeader=()=>{ y+=headerH; };
  drawHeader();
  const body = rows.map((row,rIdx)=>columns.map((c)=> (c.value?c.value(row,rIdx):row[c.key]));
  body.forEach((cells)=>{
    const wrapped = cells.map((v,i)=>doc.splitTextToSize(String(v), finalWidths[i]-2.5));
    const lineCount = Math.max(1,...wrapped.map(w=>w.length));
    const rowH = Math.max(7, lineCount*3.6+2.4);
    if (y+rowH > bottomLimit) { doc.addPage(); y=20; drawHeader(); }
    y+=rowH;
  });
  console.log('final page count', doc.getNumberOfPages(), 'final y', y);
  return doc;
}
const rwf = (n) => `${Number(n || 0).toLocaleString()} RWF`;
const columns = [
 { key: 'borrower', header: 'Borrower', width: 1.9, value: (r) => r.borrower },
 { key: 'customer_id', header: 'Customer ID', width: 1.1, value: (r) => r.customer_id },
 { key: 'title', header: 'Book Title', width: 2.0, value: (r) => r.title },
 { key: 'copy_code', header: 'Copy Barcode', width: 1.3, value: (r) => r.copy_code },
 { key: 'fine_type', header: 'Description', width: 1.5, value: (r) => r.description },
 { key: 'amount_charged', header: 'Official Amount Charged', width: 1.5, align: 'right', value: (r) => rwf(r.amount) },
 { key: 'amount_paid', header: 'Amount Paid', width: 1.3, align: 'right', value: (r) => rwf(r.paid) },
 { key: 'outstanding', header: 'Outstanding Balance', width: 1.5, align: 'right', value: (r) => rwf(r.outstanding) },
 { key: 'status', header: 'Payment Status', width: 1.1, value: (r) => r.status },
 { key: 'payment_date', header: 'Payment Date', width: 1.5, value: (r) => r.payment_date },
 { key: 'payment_method', header: 'Method', width: 1.1, value: (r) => r.method }
];
const rows = Array.from({length:26},(_,i)=>({
 borrower:'Ezras MITWERI', customer_id:'TCH0001', title:'Biology S1 (Long Title variant)', copy_code:'HH0N21H5QXE',
 description:'Late return', amount:10000, paid:5000, outstanding:5000, status:'PARTIAL', payment_date:'2026-10-15 14:00', method:'CASH'
}));
buildPdfMock(columns,rows,true);