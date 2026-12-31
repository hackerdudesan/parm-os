'use strict';
// ToDo 659: key-assignment defaults are the English version's
// values in every display language; only row labels localize.
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const tpl=fs.readFileSync(path.join(root,'template.html'),'utf8');
let fail=0; const check=(n,c,d)=>{console.log((c?'PASS ':'FAIL ')+n+(d?' '+d:'')); if(!c)fail++;};
const expected={up:['ArrowUp','e'],down:['ArrowDown','x'],date:['a',null],addr:['ArrowLeft','s'],todo:['d','ArrowRight'],memo:['f',null],home:['1',null],menu:['2',null],cmd:['3',null]};
for(const [id,exp] of Object.entries(expected)){
  const m=tpl.match(new RegExp("id: '"+id+"',[^}]*defaults: \\[([^\\]]*)\\]"));
  const got=m?m[1].split(',').map(x=>{x=x.trim();return x==='null'?null:x.replace(/^'|'$/g,'');}):null;
  check('default '+id+' = English '+JSON.stringify(exp),JSON.stringify(got)===JSON.stringify(exp),JSON.stringify(got));
}
// No language-conditional default anywhere in the dialog code.
const section=tpl.slice(tpl.indexOf('HARDKEY_DEFS'),tpl.indexOf('function hardKeyDefaultAssignments'));
check('defaults have no locale/language branch',!/locale|language|parmT|enUS|jaJP|deDE|frFR|itIT|esES/.test(section));
// Every language in the catalog carries the row labels
// (labels localize, values do not).
const catalog=JSON.parse(fs.readFileSync(path.join(root,'i18n','catalog.json'),'utf8'));
const entries=Array.isArray(catalog)?catalog:(catalog.strings||catalog.entries||[]);
for(const loc of ['en','ja']){
  const keys=['host.keyAssign.up','host.keyAssign.down','host.pim.date','host.pim.address','host.pim.todo','host.pim.memo','host.keyAssign.home','host.keyAssign.menu','host.keyAssign.cmd'];
  const missing=keys.filter(k=>{const e=entries.find(x=>x.id===k);return !e||typeof e[loc]!=='string'||!e[loc].length;});
  check(loc+' row labels present',missing.length===0,missing.join(','));
}
console.log(fail?'FAILURES '+fail:'ALL PASS'); process.exit(fail?1:0);
