const fs=require('fs');let s=fs.readFileSync('ocr.js','utf8');
const a="      return t[0].match(/^\d{1,2}/)[0] + 'º ' + t[1][0] + 'ª';";
if(!s.includes(a)) throw 'no';
s=s.replace(a,"      { const f = t[0].match(/^\d{1,2}/)[0]; return (f.length === 2 && /[90]$/.test(f) ? f[0] : f) + 'º ' + t[1][0] + 'ª'; }");
fs.writeFileSync('ocr.js',s);console.log('ok');
