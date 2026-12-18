import * as FX from './formula.mjs';
export const PEOPLE=['Bea Novak','Cyril Frei','Ada Lindt','Dan Rossi','Eva Brandt'];
export const COLUMNS=[
 {key:'point',label:'Point',type:'text',width:282},
 {key:'status',label:'Status',type:'choice',width:108,options:['Open','In progress','Done']},
 {key:'area',label:'Area',type:'choice',width:114,options:['Data','Integration','People','Operations','Security']},
 {key:'owner',label:'Owner',type:'person',width:138},
 {key:'due',label:'Due',type:'date',width:82},
 {key:'days',label:'Days',type:'number',width:80,total:'sum'},
 {key:'risk',label:'Risk',type:'number',width:70,total:'none'},
 {key:'weight',label:'Weight',type:'calc',width:90,formula:'{days} * {risk}',total:'sum'},
 {key:'supplier',label:'Supplier',type:'text',width:138}];
const R=[['Agree on one customer number','Data',0,'2027-01-08',5,5,'Open'],['Move the weekly export to the new path','Integration',1,'2027-01-12',8,4,'Open'],['Decide who approves new sources','People',2,'2027-01-14',2,4,'Open'],['Test the restore from backup','Operations',3,'2027-01-15',3,5,'Open'],['Train the first 20 report authors','People',4,'2027-01-19',6,2,'Open'],['Retire the old file server','Operations',3,'2027-01-29',2,3,'Open'],['Connect the trade data source','Integration',1,'2026-12-22',5,3,'In progress'],['Write the access rules','Security',2,'2026-12-22',3,4,'In progress'],['Load two years of history','Data',0,'2027-01-05',8,2,'In progress'],['Set the 8 am freshness target','Data',0,'2027-01-06',1,3,'In progress'],['Review costs after month one','Operations',3,'2027-01-30',2,2,'In progress'],['Choose the table format','Data',0,'2026-12-03',3,4,'Done'],['Sign in with company accounts','Security',2,'2026-12-08',4,4,'Done'],['Pick the pilot team','People',4,'2026-12-10',1,2,'Done']];
const S=['','Brightline','','Cobalt Systems','Elm Academy','Cobalt Systems','Brightline','Alder & Co','Brightlne','Delta Works','','Delta Works','Alder & Co',''];
export const ROWS=R.map((r,i)=>({id:'r'+(i+1),...(S[i]?{supplier:S[i]}:{}),point:r[0],area:r[1],owner:PEOPLE[r[2]],due:r[3],days:r[4],risk:r[5],status:r[6]}));
export const VIEWS=[
 {id:'all',name:'All points',kind:'grid',filters:[],sort:null,group:null,hidden:[]},
 {id:'open',name:'Still open',kind:'grid',filters:[{key:'status',op:'isNot',value:'Done'}],sort:{key:'due',desc:false},group:null,hidden:[]},
 {id:'board',name:'Board',kind:'board',filters:[],sort:null,group:'status',hidden:[]},
 {id:'form',name:'Form',kind:'form',filters:[],sort:null,group:null,hidden:[]}];
/** Which columns each chart of the document reads. */
export const CHARTS=[{title:'Weight by area',by:'area',sum:'weight',skip:['status','Done'],needs:['area','weight','status']},{title:'Days by status',by:'status',sum:'days',needs:['status','days']}];
export const SUP={id:'sup',name:'Suppliers',one:'supplier',home:'Personal',cols:[{key:'name',label:'Name',type:'text',width:200},{key:'city',label:'City',type:'choice',width:120,options:['Zurich','Basel','Bern','Vienna']},{key:'contact',label:'Contact',type:'text',width:170},{key:'phone',label:'Phone',type:'text',width:170},{key:'rate',label:'Day rate',type:'number',width:110}],
 rows:[['Alder & Co','Zurich','Mia Keller','+41 44 555 01 12',1450],['Brightline','Basel','Jonas Graf','+41 61 555 04 31',1280],['Cobalt Systems','Vienna','Lena Huber','+43 1 555 08 76',1390],['Delta Works','Bern','Noah Frank','+41 31 555 02 45',1100],['Elm Academy','Zurich','Sara Vogt','+41 44 555 07 90',980],['Fern Logistics','Basel','Paul Maier','+41 61 555 09 18',870]].map((r,i)=>({id:'s'+(i+1),name:r[0],city:r[1],contact:r[2],phone:r[3],rate:r[4]})),
 views:[{id:'sall',name:'All suppliers',kind:'grid',filters:[],sort:null,group:null,hidden:[]}]};
export const READY={id:'ready',name:'Rollout readiness',one:'point',home:'doc',cols:COLUMNS,rows:ROWS,views:VIEWS};
// ---- column kinds. `type` says how a column is made, `kind` what its values are
export const kind=c=>c.kind||c.type;
export const isNum=c=>['number','calc','sum'].includes(kind(c));
export const picks=c=>['choice','person','ref'].includes(c.type);
export const listy=c=>['choice','person','ref'].includes(kind(c));
export const computed=c=>['calc','from','sum'].includes(c.type)||!!c.asOf;
export const optionsOf=c=>kind(c)==='person'?PEOPLE:c.type==='ref'?(c.target?.rows.map(r=>r[c.target.cols[0].key]).filter(Boolean)||[]):c.options||[];
/** Every value that occurs, so that no row is ever left undrawn. */
export const buckets=(c,rows)=>{const o=[...new Set(optionsOf(c))],seen=new Set(rows.map(r=>r[c.key]).filter(v=>!blank(v)));return c.type==='ref'||c.type==='from'?[...o.filter(x=>seen.has(x)),...[...seen].filter(x=>!o.includes(x))]:[...o,...[...seen].filter(x=>!o.includes(x))]};
const blank=v=>v===undefined||v===null||v==='';export const isBlank=blank;
// ---- calculations: one language with the charts' formulas (docs/chart-format.md), plus conditions, text and dates.
// Columns are written {key}; the person sees and types their names. Never evaluates code.
// Row order is not part of a table, so the charts' running(), previous() and first() are not offered here.
const TODAY='2026-12-17';
const isDate=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v);
const dnum=v=>Date.UTC(+v.slice(0,4),+v.slice(5,7)-1,+v.slice(8,10))/864e5;
const dstr=n=>new Date(n*864e5).toISOString().slice(0,10);
const one=v=>Array.isArray(v)?(v.length===1?v[0]:v):v;
const num=v=>{v=one(v);if(blank(v))throw 2;if(typeof v!=='number')throw 1;return v};
const list=a=>a.flatMap(x=>Array.isArray(x)?x:[x]).filter(x=>!blank(x));
const FN={
 if:(a)=>a,and:(...a)=>a.every(Boolean),or:(...a)=>a.some(Boolean),not:a=>!a,
 round:(v,d=0)=>{const f=10**num(d);return Math.round(num(v)*f)/f},abs:v=>Math.abs(num(v)),
 min:(...a)=>Math.min(...list(a).map(num)),max:(...a)=>Math.max(...list(a).map(num)),sum:(...a)=>{const l=list(a).map(num);if(!l.length)throw 2;return l.reduce((x,y)=>x+y,0)},count:(...a)=>list(a).length,average:(...a)=>{const l=list(a).map(num);if(!l.length)throw 2;return l.reduce((x,y)=>x+y,0)/l.length},
 today:()=>TODAY,days:(a,b)=>{a=one(a);b=one(b);if(blank(a)||blank(b))throw 2;if(!isDate(a)||!isDate(b))throw 1;return dnum(b)-dnum(a)},add_days:(d,n)=>{d=one(d);if(blank(d))throw 2;if(!isDate(d))throw 1;return dstr(dnum(d)+num(n))},
 year:d=>{d=one(d);if(blank(d))throw 2;if(!isDate(d))throw 1;return +d.slice(0,4)},month:d=>{d=one(d);if(blank(d))throw 2;if(!isDate(d))throw 1;return +d.slice(5,7)},
 join:(sep,...a)=>list(a).map(String).join(String(sep??'')),upper:t=>String(one(t)??'').toUpperCase(),lower:t=>String(one(t)??'').toLowerCase(),left:(t,n)=>String(one(t)??'').slice(0,num(n)),
 contains:(t,p)=>String(one(t)??'').toLowerCase().includes(String(one(p)??'').toLowerCase()),blank:v=>blank(one(v))||Array.isArray(v)&&!v.length};
export const FUNCTIONS=FX.FUNCTIONS.map(f=>f.name.toLowerCase());
/** undefined: the formula cannot be read. null: no value for this row (an empty cell, a division by 0). Otherwise a number, text, date or yes/no. */
export function calc(formula,get,columns,all){
 /* the Atlas formula language (formula.mjs, DG-596): Excel syntax, columns as {key} */
 if(!formula||!formula.trim())return null;
 const r=FX.check(formula,{where:'t',names:columns.map(c=>({label:c.key,type:kind(c)}))});if(!r.ast||r.diags.length)return undefined;
 const plain=v=>Array.isArray(v)?v.map(x=>x?.ref?x.text:x):v?.ref?v.text:v;
 const v=FX.evaluate(r.ast,{get:k=>{const c=columns.find(c=>c.key===k);if(!c)return null;const x=get(c);return x===undefined?null:plain(x)},all:(k)=>{const c=columns.find(c=>c.key===k);return c&&all?all(c).map(plain):[]}});
 if(FX.isErr(v))return null;if(typeof v==='number')return isFinite(v)?Math.round(v*100)/100:null;if(Array.isArray(v))return v.length?v:null;return v===''?null:v}
/** All tables with their connected, added-up and calculated values. A circle gives an empty value, never a hang. */
export function solve(tables){const memo=new Map(),busy=new Set();
 const resolved={};for(const t of Object.values(tables))resolved[t.id]={...t,cols:t.cols.map(c=>({...c}))};
 const K=(t,c,n=0)=>{if(n>6||!c)return 'text';if(c.type==='from'){const v=t.cols.find(x=>x.key===c.via),T=v&&resolved[v.table],s=T?.cols.find(x=>x.key===c.col);if(!s)return 'text';c.options=s.options;return s.type==='ref'?'text':K(T,s,n+1)}if(c.type==='sum')return c.agg==='latest'?'date':'number';return c.type};
 for(const t of Object.values(resolved))for(const c of t.cols){if(c.type==='from'||c.type==='sum')c.kind=K(t,c);if(c.type==='ref')c.target=resolved[c.table]}
 const name=(T,id)=>{const r=T?.rows.find(r=>r.id===id);return r?String(r[T.cols[0].key]??''):T?.gone?.[id]?`${T.gone[id]}, deleted`:null};
 const val=(t,row,c)=>{if(!computed(c)||c.asOf){const v=row[c.key];if(c.type==='ref'&&Array.isArray(v)){const L=v.map(x=>x?.ref?name(resolved[c.table],x.ref)??x.text:x).filter(x=>!blank(x));return L.length?L:null}return c.type==='ref'&&v?.ref?name(resolved[c.table],v.ref)??v.text??null:v}
  const k=t.id+'|'+row.id+'|'+c.key;if(memo.has(k))return memo.get(k);if(busy.has(k))return null;busy.add(k);let v=null;
  if(c.type==='calc')v=calc(c.formula,x=>val(t,row,x),t.cols,x=>t.rows.map(r=>val(t,r,x)))??null;
  else if(c.type==='from'){const via=t.cols.find(x=>x.key===c.via),T=via&&resolved[via.table],s=T?.cols.find(x=>x.key===c.col),lk=row[via.key];if(Array.isArray(lk)){const L=s?lk.map(x=>x?.ref&&T.rows.find(r=>r.id===x.ref)).filter(Boolean).map(r=>val(T,r,s)).filter(x=>!blank(x)):[];v=L.length?L:null}else{const r=s&&lk?.ref&&T.rows.find(r=>r.id===lk.ref);v=r?val(T,r,s)??null:null}}
  else if(c.type==='sum'){v=addUp(resolved,t,row,c,val)}
  busy.delete(k);memo.set(k,v);return v};
 for(const t of Object.values(resolved))t.rows=t.rows.map(row=>{const o={...row};for(const c of t.cols){if(c.type==='ref'){const x=row[c.key],T=resolved[c.table];if(Array.isArray(x))o['@'+c.key]=x.map(y=>y?.ref).filter(id=>id&&(T?.rows.some(q=>q.id===id)||T?.gone?.[id]));else{const id=x?.ref||row['@'+c.key]||null;o['@'+c.key]=id&&(T?.rows.some(q=>q.id===id)||T?.gone?.[id])?id:null}}if(computed(c)||c.type==='ref')o[c.key]=val(t,row,c)}return o});
 for(const t of Object.values(resolved))for(const c of t.cols)if(c.type==='calc'){const v=t.rows.map(r=>r[c.key]).filter(x=>!blank(x)&&!Array.isArray(x));c.kind=!v.length||v.every(x=>typeof x==='number')?'number':v.every(isDate)?'date':v.every(x=>typeof x==='boolean')?'check':'text'}
 return resolved}
function addUp(all,t,row,c,val){const T=all[c.table],ref=T?.cols.find(x=>x.key===c.ref),s=T?.cols.find(x=>x.key===c.col);if(!ref)return null;
 const has=r=>{const x=r[ref.key],a=r['@'+ref.key];if(Array.isArray(a))return a.includes(row.id);if(Array.isArray(x))return x.some(y=>y?.ref===row.id);return (a??x?.ref)===row.id};let rs=T.rows.filter(has);if(c.where){const w=T.cols.find(x=>x.key===c.where.key);if(w)rs=rs.filter(r=>val(T,r,w)===c.where.value)}
 if(c.agg==='count')return rs.length;if(!s)return null;const v=rs.map(r=>val(T,r,s)).filter(x=>typeof x==='number');if(!v.length)return c.agg==='sum'?0:null;
 const n=c.agg==='average'?v.reduce((a,b)=>a+b,0)/v.length:c.agg==='largest'?Math.max(...v):c.agg==='smallest'?Math.min(...v):v.reduce((a,b)=>a+b,0);return Math.round(n*100)/100}
export function offer(t,c,tables,no=[]){if(c.type!=='text'||t.cols[0].key===c.key)return null;const names=t.rows.map(r=>r[c.key]).filter(v=>!blank(v)).map(v=>String(v).trim());const d=new Set(names.map(n=>n.toLowerCase()));if(d.size<3)return null;
 for(const T of Object.values(tables)){if(T.id===t.id||T.fixed||no.includes(t.id+c.key+T.id))continue;const m=new Map();T.rows.forEach(r=>{const n=String(r[T.cols[0].key]??'').trim().toLowerCase();m.set(n,(m.get(n)||0)+1)});const hit=names.filter(n=>m.get(n.toLowerCase())===1).length;if(hit/names.length>=.8)return {table:T.id,name:T.name,hit,of:names.length,miss:[...new Set(names.filter(n=>m.get(n.toLowerCase())!==1))]}}return null}
export const toRef=(v,T)=>{if(blank(v)||v?.ref)return v;/* the text as typed stays beside the id */const q=String(v).trim().toLowerCase();const m=T.rows.filter(r=>String(r[T.cols[0].key]??'').trim().toLowerCase()===q);return m.length===1?{ref:m[0].id,text:String(v).trim()}:v};
export const showFormula=(f,cols)=>FX.toShown(f,cols);
export function readFormula(text,cols){const by=[...cols].sort((a,b)=>b.label.length-a.label.length);let out='',k=0;const W=/[\p{L}\p{N}_]/u;
 while(k<text.length){const ch=text[k];if(ch==='"'){const e=text.indexOf('"',k+1);const end=e<0?text.length:e+1;out+=text.slice(k,end);k=end;continue}
  const prev=text[k-1];const c=!prev||!W.test(prev)?by.find(c=>text.slice(k,k+c.label.length).toLowerCase()===c.label.toLowerCase()&&!W.test(text[k+c.label.length]||' ')&&!(text[k+c.label.length]==='('||/^\s*\(/.test(text.slice(k+c.label.length))&&FUNCTIONS.includes(c.label.toLowerCase()))):null;
  if(c){out+=`{${c.key}}`;k+=c.label.length;continue}
  out+=ch==='*'||/^x\b/i.test(text.slice(k))&&/[\s}\d)]$/.test(out)?'×':ch==='/'?'÷':ch;k++}
 return out}
const NOW=new Date('2026-12-17');
const MON=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const iso=(y,m,d)=>{y=+y;if(y<100)y+=2000;const t=new Date(Date.UTC(y,m-1,d));return t.getUTCMonth()===m-1&&t.getUTCDate()===+d?t.toISOString().slice(0,10):undefined};
/** Reads what was typed or pasted. undefined: it does not fit, and the caller keeps and marks the text. Never guesses from a part of the text. */
export function parse(text,c,strict){if(typeof text==='number'||typeof text==='boolean')text=String(text);const s=String(text?.ref?'':text??'').trim();if(s==='')return null;
 if(strict&&c.type==='number'&&/^-?\d{1,3}[.,]\d{3}$/.test(s))return undefined;/* 1,234 or 1.234? */
 if(strict&&c.type==='date'){const m=s.match(/^(\d\d?)\/(\d\d?)\/\d{2,4}$/);if(m&&+m[1]<=12&&+m[2]<=12&&m[1]!==m[2])return undefined}
 if(c.type==='number'){let t=s.replace(/^([€$£]|CHF|EUR|USD|GBP|Fr\.)\s*|\s*([€$£%]|CHF|EUR|USD|GBP|Fr\.|\.[-–—])$/gi,'').replace(/[\s’']/g,'');if(/^-?\d{1,3}(\.\d{3})+,\d+$/.test(t)||/^-?\d{1,3}(\.\d{3}){2,}$/.test(t))t=t.replace(/\./g,'').replace(',','.');else if(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t))t=t.replace(/,/g,'');else if(/^-?\d+,\d+$/.test(t))t=t.replace(',','.');return /^-?\d+(\.\d+)?$/.test(t)?parseFloat(t):undefined}
 if(c.type==='check')return /^(yes|true|1|x|ja|✓)$/i.test(s)?true:/^(no|false|0|nein)$/i.test(s)?false:undefined;
 if(c.type==='date'){let m;if(m=s.match(/^(\d{4})-(\d\d?)-(\d\d?)$/))return iso(m[1],+m[2],+m[3]);if(m=s.match(/^(\d\d?)\.(\d\d?)\.(\d{2,4})$/))return iso(m[3],+m[2],+m[1]);
  if(m=s.match(/^(\d\d?)\.(\d\d?)\.?$/))return [2026,2027].map(y=>iso(y,+m[2],+m[1])).filter(Boolean).sort((a,b)=>Math.abs(new Date(a)-NOW)-Math.abs(new Date(b)-NOW))[0];
  if(m=s.match(/^(\d\d?)\/(\d\d?)\/(\d{2,4})$/))return +m[2]>12?iso(m[3],+m[1],+m[2]):iso(m[3],+m[2],+m[1]);
  if(m=s.match(/^(\d\d?)\.? ([a-z]{3})[a-z]*\.?,? ?(\d{4})?$/i)||(m=s.match(/^([a-z]{3})[a-z]* (\d\d?),? ?(\d{4})?$/i))&&(m=[0,m[2],m[1],m[3]])){const k=MON.indexOf(m[2].toLowerCase());return k<0?undefined:m[3]?iso(m[3],k+1,+m[1]):[2026,2027].map(y=>iso(y,k+1,+m[1])).filter(Boolean).sort((a,b)=>Math.abs(new Date(a)-NOW)-Math.abs(new Date(b)-NOW))[0]}return undefined}
 if(c.type==='person'){const q=s.toLowerCase(),e=PEOPLE.filter(p=>p.toLowerCase()===q||p.toLowerCase().split(' ').includes(q));return e.length===1?e[0]:undefined}
 if(c.type==='choice')return (c.options||[]).find(o=>o.toLowerCase()===s.toLowerCase())||s;
 if(c.type==='ref'&&c.many){const L=s.split(/\s*[;\n]\s*/).filter(Boolean).map(x=>c.target?toRef(x,c.target):x);return L.length?L:null}
 if(c.type==='ref')return c.target?toRef(s,c.target):s;
 return s}
/** What is stored: the value, or the text as typed when it does not fit. */
export const take=(t,c,strict)=>{const v=parse(t,c,strict);return v===undefined?String(t).trim():v};
export const fits=(v,c)=>{if(blank(v)||computed(c))return true;switch(c.type){case'number':return typeof v==='number';case'date':return /^\d{4}-\d\d-\d\d$/.test(v)&&!isNaN(new Date(v));case'person':return PEOPLE.includes(v);case'choice':return (c.options||[]).includes(v);case'check':return typeof v==='boolean';default:return true}};
export const guessType=n=>/(date|due|when|day of|deadline|start|end)\b/i.test(n)?'date':/(owner|person|who|assignee|contact|reviewer)/i.test(n)?'person':/\?$|^(is|has|done|approved)\b/i.test(n)?'check':/(cost|price|amount|number|count|hours|days|score|budget|€|%|qty|size)/i.test(n)?'number':/(status|type|category|priority|phase|stage|team|area)/i.test(n)?'choice':'text';
export const passes=(r,f)=>{const v=r[f.key];switch(f.op){case'is':return String(v??'')===String(f.value);case'isNot':return String(v??'')!==String(f.value);case'has':return String(v??'').toLowerCase().includes(String(f.value).toLowerCase());case'above':return typeof v==='number'&&v>+f.value;case'below':return typeof v==='number'&&v<+f.value;case'before':return !blank(v)&&v<f.value;case'after':return !blank(v)&&v>f.value;case'empty':return blank(v);default:return true}};
export const OPS=c=>listy(c)?[['is','is'],['isNot','is not'],['empty','is empty']]:isNum(c)?[['above','is above'],['below','is below'],['empty','is empty']]:kind(c)==='date'?[['before','is before'],['after','is after'],['empty','is empty']]:kind(c)==='check'?[['is','is']]:[['has','contains'],['is','is'],['empty','is empty']];
export function shape(rows,v,cols,search){let o=rows.filter(r=>v.filters.every(f=>!cols.some(c=>c.key===f.key)||(f.value===''&&f.op!=='empty')||passes(r,f)));
 if(search){const q=search.toLowerCase();o=o.filter(r=>cols.some(c=>String(r[c.key]??'').toLowerCase().includes(q)))}
 const s=v.sort,c=s&&cols.find(c=>c.key===s.key);if(c){const rank=x=>kind(c)==='choice'?((c.options||[]).indexOf(x)+1||99):isNum(c)&&typeof x==='string'?Infinity:x;o=[...o].sort((a,b)=>{const x=rank(a[c.key]),y=rank(b[c.key]);if(blank(x))return 1;if(blank(y))return -1;return (x<y?-1:x>y?1:0)*(s.desc?-1:1)})}
 return o}
export const total=(rows,c)=>{const v=rows.map(r=>r[c.key]).filter(x=>typeof x==='number');if(!v.length||!c.total||c.total==='none')return null;const s=v.reduce((a,b)=>a+b,0);return c.total==='average'?Math.round(s/v.length*10)/10:Math.round(s*100)/100};

/** Columns that would be worked out from themselves, as labels; null when there is no circle. Checked per column, over all tables. */
export function circle(tables){const at=(t,k)=>tables[t]?.cols.find(c=>c.key===k),done=new Set();
 const next=(t,c)=>c.asOf?[]:c.type==='calc'?(c.formula?.match(/\{[^}]+\}/g)||[]).map(x=>[t,x.slice(1,-1)]):c.type==='from'?(v=>v?[[v.table,c.col]]:[])(at(t,c.via)):c.type==='sum'?[[c.table,c.agg==='count'?null:c.col],[c.table,c.where?.key]].filter(x=>x[1]):[];
 const walk=(t,k,path)=>{const id=t+'|'+k,i=path.findIndex(p=>p[0]===id);if(i>=0)return path.slice(i).map(p=>p[1]);if(done.has(id))return null;const c=at(t,k);if(!c)return null;for(const [a,b] of next(t,c)){const h=walk(a,b,[...path,[id,c.label]]);if(h)return h}done.add(id);return null};
 for(const t of Object.values(tables))for(const c of t.cols){const h=walk(t.id,c.key,[]);if(h)return h}return null}
/** Calculations that use these columns, and the ones that use those. */
export function dependents(t,keys){const k=new Set(keys);for(let n=0;n<9;n++)for(const c of t.cols)if(c.type==='calc'&&[...k].some(x=>c.formula?.includes(`{${x}}`)))k.add(c.key);return [...k]}
/** Cells from the clipboard. A cell with a line break or a tab inside quotes stays one cell. */
export function cells(text){const t=text.replace(/\r\n?/g,'\n').replace(/\n+$/,'');const out=[[]];let cur='',i=0;while(i<=t.length){const ch=t[i];if(cur===''&&ch==='"'&&/(^|[\t\n])$/.test(t.slice(0,i))){let j=i+1,b='';for(;j<t.length;j++){if(t[j]==='"'){if(t[j+1]==='"'){b+='"';j++;continue}break}b+=t[j]}if(j<t.length&&(j+1===t.length||'\t\n'.includes(t[j+1]))){cur=b.replace(/\s*\n\s*/g,' ');i=j+1;continue}}if(ch===undefined||ch==='\t'||ch==='\n'){out.at(-1).push(cur);cur='';if(ch==='\n')out.push([]);i++;continue}cur+=ch;i++}return out}

/** What other people get: columns marked as only the owner's, and everything worked out from them, are not there at all. */
export function forOthers(t){const own=t.cols.filter(c=>c.mine).map(c=>c.key);if(!own.length)return t;const k=new Set([...own,...t.cols.filter(c=>own.includes(c.via)).map(c=>c.key)]);dependents(t,[...k]).forEach(x=>k.add(x));return {...t,cols:t.cols.filter(c=>!k.has(c.key)),rows:t.rows.map(r=>Object.fromEntries(Object.entries(r).filter(([x])=>!k.has(x.replace(/^@/,'')))))}}
