import { useState, useMemo } from 'react';
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription, Input, Switch } from '@elabs-ai/components-ui';
import { Globe, FileSpreadsheet, FileText, FileType, Search, ArrowUp, ArrowDown, Waypoints, Lock, EyeOff, Info, Table2 } from 'lucide-react';
import * as M from './model.mjs';
import { TI, Value, plural, fmt, Pick } from './parts.jsx';
import { tone } from './colour.jsx';
const join=L=>L.length>1?L.slice(0,-1).join(', ')+' and '+L.at(-1):L[0];
const dd=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
export const STAMP='18 December 2026, 01:52';
/** A cell as plain text, the way every file writes it. Several links are joined with "; ". */
export const textOf=(c,v)=>M.isBlank(v)?'':Array.isArray(v)?v.map(x=>textOf(c,x)).join('; '):typeof v==='number'?String(v):typeof v==='boolean'?(v?'Yes':'No'):String(v);

/**
 * What a file holds, decided once for every format: the same columns, rows and words go into the page, the sheet, the CSV and the PDF.
 * Left out, always named: columns the person may not take along, internal columns and private answers for a customer, and everything worked out from them.
 */
export function plan(tables,{who,cols,hidden}){const ids=new Set(tables.map(t=>t.id));return tables.map(t=>{const out=[];const drop=new Set();
  const lab=x=>t.cols.find(c=>c.key===x)?.label;const add=(keys,why)=>{const k=M.dependents(t,keys);for(const x of k)if(!drop.has(x)){drop.add(x);out.push({label:lab(x),why:keys.includes(x)||why==='hidden in the view'?why:`worked out from ${join(keys.map(lab))}`})}};
  add(t.cols.filter(c=>c.mine).map(c=>c.key),'only its owner sees it');
  if(who==='customer')add(t.cols.filter(c=>c.internal).map(c=>c.key),'marked “Only for us”');
  if(cols==='view')add((hidden[t.id]||[]).filter(k=>k!==t.cols[0].key&&!drop.has(k)),'hidden in the view');
  const C=t.cols.filter(c=>!drop.has(c.key)&&!out.some(o=>o.label===c.label&&o.why!=='hidden in the view'));
  const priv=who==='customer'?t.rows.filter(r=>r.priv):[];const rows=t.rows.filter(r=>!priv.includes(r));
  return {t,cols:t.cols.filter(c=>!drop.has(c.key)),rows,out:out.filter(o=>o.why!=='hidden in the view'),hid:out.filter(o=>o.why==='hidden in the view'),priv:priv.length,linksIn:t.cols.filter(c=>c.type==='ref'&&!drop.has(c.key)).map(c=>({c,inFile:ids.has(c.table)}))}})}

const FORMATS=[['page',Globe,'Interactive page','One file that opens in any browser. Search, sort and filter work, nothing can be changed'],['xlsx',FileSpreadsheet,'Excel workbook','One sheet per table, values as they are today, and a sheet that explains the columns'],['csv',FileType,'CSV','One table as plain text, for other programs'],['pdf',FileText,'PDF','For printing and for sending. Long tables continue on the next pages']];

export function ExportWindow({what,tables,hidden,customerOk=true,close,done,eva}){const [f,setF]=useState('page'),[cols,setCols]=useState('view'),[who,setWho]=useState('internal'),[at,setAt]=useState(0);
 const P=useMemo(()=>plan(tables,{who,cols,hidden}),[tables,who,cols,hidden]);const fs=FORMATS.filter(([k])=>k!=='csv'||tables.length===1);const one=P[Math.min(at,P.length-1)];
 const outs=P.flatMap(p=>p.out.map(o=>({...o,t:p.t.name}))),privN=P.reduce((a,p)=>a+p.priv,0);const loose=P.flatMap(p=>p.linksIn.filter(l=>!l.inFile).map(l=>l.c.label));
 const name=f==='page'?`${what.name}.html`:f==='xlsx'?`${what.name}.xlsx`:f==='csv'?`${one.t.name}.csv`:`${what.name}.pdf`;
 return <Dialog open onOpenChange={o=>{if(!o)close()}}><DialogContent className="xw" aria-describedby={undefined}>
  <div className="xrail"><DialogTitle>Download {what.kind==='book'?'workbook':what.kind==='doc'?'document':'table'}</DialogTitle><div role="radiogroup" aria-label="Format" className="xfmts">{fs.map(([k,I,l,h])=><button key={k} type="button" role="radio" aria-checked={f===k} className="xfmt" onClick={()=>setF(k)}><I size={18}/><span><b>{l}</b><small>{h}</small></span></button>)}</div>
   <div className="xopts"><label><span>Columns</span><Pick label="Columns" className="w-full" value={cols} set={setCols} items={[['view','As the view shows them'],['all','All columns']]}/></label>{customerOk&&<label><span>For</span><Pick label="Who it is for" className="w-full" value={who} set={setWho} items={[['internal','People in our organization'],['customer','A customer']]}/></label>}</div></div>
  <div className="xmain"><div className="xprev">{f==='page'?<OfflinePage P={P} title={what.name}/>:f==='xlsx'?<Sheets P={P}/>:f==='csv'?<Csv p={one}/>:<Pdf P={P} title={what.name}/>}</div>
   <div className="xfacts">{tables.length>1&&f==='csv'?null:<p><Info size={15}/><span><b>{name}</b> · {P.map(p=>`${p.t.name}: ${plural(p.rows.length,p.t.one||'row')}, ${plural(p.cols.length,'column')}`).join(' · ')}. Values as of {STAMP}; the file is never updated.</span></p>}
    {(outs.length>0||privN>0)&&<p><EyeOff size={15}/><span>Left out: {join([...outs.map(o=>`${o.label} (${o.why})`),...(privN?[`${plural(privN,'answer')} sent only to you`]:[])])}.</span></p>}
    {loose.length>0&&<p><Waypoints size={15}/><span>{join([...new Set(loose)])} {loose.length===1?'shows':'show'} names only; {loose.length===1?'its table is':'their tables are'} not in this file.</span></p>}
    <p><Lock size={15}/><span>The file leaves Atlas: who opens it is not checked. Atlas notes that {eva?'you':'you'} downloaded it.</span></p></div>
   <div className="xgo"><Button variant="ghost" onClick={close}>Cancel</Button><Button onClick={()=>done({f,name,who})}>Download</Button></div></div></DialogContent></Dialog>}

/** The offline page: the same table as in Atlas, read only, with its own search and order. */
export function OfflinePage({P,title}){const [tab,setTab]=useState(0),[q,setQ]=useState(''),[sort,setSort]=useState(null),[hit,setHit]=useState(null);const p=P[tab];const ids=Object.fromEntries(P.map((x,i)=>[x.t.id,i]));
 const rows=useMemo(()=>{let r=p.rows;if(q){const s=q.toLowerCase();r=r.filter(x=>p.cols.some(c=>textOf(c,x[c.key]).toLowerCase().includes(s)))}if(sort){const c=p.cols.find(c=>c.key===sort.k);r=[...r].sort((a,b)=>{const x=a[c.key],y=b[c.key];if(M.isBlank(x))return 1;if(M.isBlank(y))return -1;return (x<y?-1:x>y?1:0)*(sort.d?-1:1)})}return r},[p,q,sort]);
 const go=(c,r)=>{const i=ids[c.table];if(i===undefined)return;setTab(i);setQ('');setSort(null);setHit(r['@'+c.key])};
 return <div className="opage" data-theme-fixed><header><b>{title}</b><span>As of {STAMP} · Not updated</span></header>{P.length>1&&<nav role="tablist" aria-label="Tables">{P.map((x,i)=><button key={x.t.id} role="tab" aria-selected={i===tab} onClick={()=>{setTab(i);setHit(null);setSort(null)}}>{x.t.name}</button>)}</nav>}
  <div className="obar"><label><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder={`Find in ${p.t.name}`} aria-label="Find"/></label><span>{plural(rows.length,p.t.one||'row')}</span></div>
  <div className="oscroll"><table><thead><tr>{p.cols.map(c=>{const I=TI[c.type]||Table2;return <th key={c.key} data-num={M.isNum(c)||undefined}><button type="button" onClick={()=>setSort(s=>s?.k===c.key?(s.d?null:{k:c.key,d:true}):{k:c.key,d:false})}><I size={12}/>{c.label}{sort?.k===c.key&&(sort.d?<ArrowDown size={12}/>:<ArrowUp size={12}/>)}</button></th>})}</tr></thead>
   <tbody>{rows.map(r=>{const x=tone(p.t.colors,r);return <tr key={r.id} data-hit={hit===r.id||undefined} style={x?{background:`var(--tone-${x.tone})`}:undefined}>{p.cols.map(c=><td key={c.key} data-num={M.isNum(c)||undefined}>{c.type==='ref'&&ids[c.table]!==undefined&&r['@'+c.key]?<button type="button" className="olink" onClick={()=>go(c,r)}>{textOf(c,r[c.key])}</button>:c.type==='ref'||Array.isArray(r[c.key])?textOf(c,r[c.key]):<Value c={c} v={r[c.key]}/>}</td>)}</tr>})}</tbody>
   {p.cols.some(c=>c.total&&c.total!=='none')&&<tfoot><tr>{p.cols.map(c=>{const v=M.total(p.rows,c);return <td key={c.key} data-num>{v==null?'':fmt.format(v)}</td>})}</tr></tfoot>}</table></div></div>}

/** The Excel file: a sheet per table, then one that says what each column is. */
function Sheets({P}){const [s,setS]=useState(0);const about=s===P.length;const p=P[s];const L='ABCDEFGHIJKLMNOP';
 const aboutRows=P.flatMap(p=>p.cols.map(c=>[p.t.name,c.label,c.type==='calc'?`Calculated: ${M.showFormula(c.formula,p.t.cols)}`:c.type==='from'?'Shown from a connected table':c.type==='sum'?'Added up from a connected table':c.type==='ref'?'Names from a connected table':({text:'Text',number:'Number',choice:'One of a list',person:'Person',date:'Date',check:'Yes or no'})[c.type]||c.type]));
 return <div className="xl"><div className="xlgrid"><table><thead><tr><th/>{(about?['Table','Column','What it holds']:p.cols).map((c,i)=><th key={i}>{L[i]}</th>)}</tr></thead><tbody>
  {about?[['Table','Column','What it holds'],...aboutRows].map((r,i)=><tr key={i} data-head={i===0||undefined}><th>{i+1}</th>{r.map((x,j)=><td key={j}>{x}</td>)}</tr>):[p.cols.map(c=>c.label),...p.rows.slice(0,40).map(r=>p.cols.map(c=>textOf(c,r[c.key])))].map((r,i)=><tr key={i} data-head={i===0||undefined}><th>{i+1}</th>{r.map((x,j)=><td key={j} data-num={i>0&&M.isNum(p.cols[j])||undefined}>{i>0&&M.isNum(p.cols[j])&&x!==''?fmt.format(+x):x}</td>)}</tr>)}</tbody></table></div>
  <nav role="tablist" aria-label="Sheets">{P.map((x,i)=><button key={x.t.id} role="tab" aria-selected={i===s} onClick={()=>setS(i)}>{x.t.name}</button>)}<button role="tab" aria-selected={about} onClick={()=>setS(P.length)}>About</button></nav></div>}

function Csv({p}){const q=x=>/[",\n;]/.test(x)?`"${x.replace(/"/g,'""')}"`:x;const t=[p.cols.map(c=>q(c.label)).join(','),...p.rows.slice(0,30).map(r=>p.cols.map(c=>q(textOf(c,r[c.key]))).join(','))].join('\n');return <pre className="xcsv" aria-label="CSV">{t}{p.rows.length>30?`\n… ${p.rows.length-30} more rows`:''}</pre>}

/** Pages as the PDF lays them out: wide tables turn to landscape, the header repeats, nothing shrinks below a readable size. */
export function Pdf({P,title}){const pages=[];for(const p of P){const wide=p.cols.reduce((a,c)=>a+(c.width||120),0)>900,per=wide?16:26;for(let i=0;i<Math.max(1,p.rows.length);i+=per)pages.push({p,wide,rows:p.rows.slice(i,i+per),first:i===0})}
 return <div className="xpdf">{pages.slice(0,3).map((g,k)=><div key={k} className="xpg" data-wide={g.wide||undefined}><div className="xpin">{k===0&&<><h2>{title}</h2><small>As of {STAMP}</small></>}{g.first&&P.length>1&&<h3>{g.p.t.name}</h3>}<table><thead><tr>{g.p.cols.map(c=><th key={c.key} data-num={M.isNum(c)||undefined}>{c.label}</th>)}</tr></thead><tbody>{g.rows.map(r=><tr key={r.id}>{g.p.cols.map(c=><td key={c.key} data-num={M.isNum(c)||undefined}>{M.isNum(c)&&typeof r[c.key]==='number'?fmt.format(r[c.key]):M.kind(c)==='date'&&/^\d{4}-\d\d-\d\d$/.test(r[c.key]||'')?dd.format(new Date(r[c.key])):textOf(c,r[c.key])}</td>)}</tr>)}</tbody></table><footer>{title} · page {k+1} of {pages.length}</footer></div></div>)}{pages.length>3&&<p className="text-muted-foreground">{pages.length-3} more pages</p>}</div>}
