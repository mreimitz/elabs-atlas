import './app.css';
import { useState, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { DataGrid, applyCellChanges } from '@elabs-ai/components-data';
import { AutoChart } from '@elabs-ai/components-charts';
import nl from './light.css?inline'; import nd from './dark.css?inline';
const s=document.createElement('style');s.textContent=nl+nd;document.head.append(s);document.documentElement.setAttribute('data-theme','light');
const q=new URLSearchParams(location.search), mode=q.get('m')||'view';
const N={BN:'Bea Novak',CF:'Cyril Frei',AL:'Ada Lindt',DR:'Dan Rossi',EB:'Eva Brandt'};
const P=[['Agree on one customer number','Data','BN','2027-01-08',5,5,'Open'],['Move the weekly export to the new path','Integration','CF','2027-01-12',8,4,'Open'],['Decide who approves new sources','People','AL','2027-01-14',2,4,'Open'],['Test the restore from backup','Operations','DR','2027-01-15',3,5,'Open'],['Train the first 20 report authors','People','EB','2027-01-19',6,2,'Open'],['Retire the old file server','Operations','DR','2027-01-29',2,3,'Open'],['Connect the trade data source','Integration','CF','2026-12-22',5,3,'In progress'],['Write the access rules','Security','AL','2026-12-22',3,4,'In progress'],['Load two years of history','Data','BN','2027-01-05',8,2,'In progress'],['Set the 8 am freshness target','Data','BN','2027-01-06',1,3,'In progress'],['Review costs after month one','Operations','DR','2027-01-30',2,2,'In progress'],['Choose the table format','Data','BN','2026-12-03',3,4,'Done'],['Sign in with company accounts','Security','AL','2026-12-08',4,4,'Done'],['Pick the pilot team','People','EB','2026-12-10',1,2,'Done']]
 .map((r,i)=>({id:'r'+i,point:r[0],area:r[1],status:r[6],owner:N[r[2]],due:r[3],days:r[4],risk:r[5]}));
const ed={editable:true};
const day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'});
const columns=[
 {accessorKey:'point',header:'Point',size:290,meta:{...ed}},
 {accessorKey:'area',header:'Area',size:112,meta:{...ed,editor:'select',options:['Data','Integration','People','Operations','Security']}},
 {accessorKey:'status',header:'Status',size:112,meta:{...ed,editor:'select',options:['Open','In progress','Done']}},
 {accessorKey:'owner',header:'Owner',size:116,meta:{...ed,editor:'select',options:Object.values(N)}},
 {accessorKey:'due',header:'Due',size:90,cell:c=>day.format(new Date(c.getValue())),meta:{...ed,editor:'date'}},
 {accessorKey:'days',header:'Days',size:90,meta:{...ed,numeric:true,align:'end',editor:'number',aggregate:'sum',validate:v=>v===null||v>=0?null:'Zero or more'}},
 {accessorKey:'risk',header:'Risk',size:90,meta:{...ed,numeric:true,align:'end',editor:'number',validate:v=>v>=1&&v<=5?null:'1 to 5'}},
 {accessorKey:'weight',header:'Weight',size:104,meta:{numeric:true,align:'end',aggregate:'sum'}}];
const group=(rows,by,f,flt=()=>true)=>{const m=new Map();rows.filter(flt).forEach(r=>m.set(r[by],(m.get(r[by])||0)+f(r)));return [...m].map(([k,v])=>({[by]:k,value:v})).sort((a,b)=>b.value-a.value)};
function App(){const [rows,set]=useState(P);window.rows=rows;
 const full=useMemo(()=>rows.map(r=>({...r,weight:r.days*r.risk})),[rows]);
 const edit=ch=>{window.changes=(window.changes||[]).concat(ch);set(o=>applyCellChanges(o,ch,r=>r.id))};
 return <div style={{padding:mode==='test'?16:24}}>
  <DataGrid columns={columns} data={full} getRowId={r=>r.id} onCellEdit={edit} showTotals={mode!=='chart'&&mode!=='test'} rowClassName={r=>mode==='chart'&&r.original.status==='Done'?'opacity-40':''} enablePagination={false} density="compact" enableFilterUI={false} maxBodyHeight="none" onChartRange={mode==='view'?r=>{window.range=r}:undefined} showStatusBar={mode==='test'}/>
  {mode==='test'&&<div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:24,marginTop:24}}><div data-c="1"><AutoChart plotHeight={180} spec={{data:group(full,'area',r=>r.weight,r=>r.status!=='Done'),x:'area',series:['value'],type:'bar',title:'Weight by area'}}/></div><div data-c="2"><AutoChart plotHeight={180} spec={{data:group(full,'status',r=>r.days),x:'status',series:['value'],type:'bar',title:'Days by status'}}/></div></div>}</div>}
createRoot(document.getElementById('r')).render(<App/>);
