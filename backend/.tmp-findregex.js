const fs=require('fs');
const p='C:/Users/PatrickMugabo/Documents/hope haven school library management/frontend/src/pages/admin/Books.jsx';
const s=fs.readFileSync(p,'utf8');
const lines=s.split(/\n/);
lines.forEach((line,i)=>{ if(/[a-zA-Z0-9_]\s*\/[^/]/.test(line) || /\/[a-zA-Z0-9].*[^\/]$/.test(line)){}});
// print lines containing likely JS regex tokens
const suspicious=['/\\/'];
s.split(/\n/).forEach((l,i) => {
 if (l.includes('\\/'
 ) || l.match(/\/[a-z]/i)) {
   console.log(i+1, l.slice(0,120));
 }
});
process.exit(0);
