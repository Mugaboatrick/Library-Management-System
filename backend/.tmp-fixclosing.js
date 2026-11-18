const fs=require('fs');
const p='C:/Users/PatrickMugabo/Documents/hope haven school library management/frontend/src/pages/admin/Books.jsx';
const s=fs.readFileSync(p,'utf8');
const needle='              <div className="col-span-full flex justify-end pt-3 pr-1">';
const idx=s.indexOf(needle);
if(idx<0){ console.log('needle missing'); process.exit(1);}
// find matching table after needle
const tail=s.slice(idx);
const closeIdx=tail.indexOf('\n          </div>\n          )}\n');
if(closeIdx<0){ console.log('closing not found'); process.exit(1);}
const closeAbs=idx+closeIdx;
const lineEnd=tail.indexOf('\n', closeIdx+3); // after )}\n
// replace only ')' before '}' with ': null'
const before=s.slice(0, closeAbs);
const after=s.slice(closeAbs);
const fixed=before+': null' + after;
fs.writeFileSync(p,fixed,'utf8');
console.log('done');
process.exit(0);
