import './app.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { A2uiSurface, createA2uiCatalog, UI_CATALOG_BINDINGS, A2UI_CATALOG_SCHEMA } from '@elabs-ai/components-ai';
import { CHARTS_A2UI_BINDINGS, CHARTS_A2UI_CATALOG_SCHEMA } from '@elabs-ai/components-charts';
import nl from './light.css?inline'; import nd from './dark.css?inline';
import { page, attack } from './pages.mjs'; import { themeLock } from './lock.mjs';
const q=new URLSearchParams(location.search), t=q.get('t')||'neutral-light';
if(t.startsWith('neutral')){const s=document.createElement('style');s.textContent=nl+nd;document.head.append(s)}
document.documentElement.setAttribute('data-theme',t.endsWith('dark')?'dark':'light');
window.themeLock=themeLock; window.page=page; window.attack=attack;
const catalog=createA2uiCatalog({...UI_CATALOG_BINDINGS,...CHARTS_A2UI_BINDINGS},{...A2UI_CATALOG_SCHEMA,...CHARTS_A2UI_CATALOG_SCHEMA});
function App(){const [st,set]=useState({sites:4,cost:18000,saved:[['Balanced','Bea Novak',4,9,162000],['Careful','Ada Lindt',3,12,216000],['Fast','Cyril Frei',6,6,108000],['With partner','Dan Rossi',9,4,72000]]});
 const s=q.get('p')==='attack'?attack:page(st);
 return <div style={{padding:28,width:'100%',boxSizing:'border-box'}}><A2uiSurface surface={s} catalog={catalog} onError={e=>{window.errs=e;console.error(JSON.stringify(e).slice(0,800))}} onAction={(a,c)=>{const v=c?.value??c?.args?.[0]??c?.event;window.last=[a,c];
  if(a.name==='set'){const x=Array.isArray(v)?v[0]:v;set(o=>({...o,[a.payload]:x}))}
  if(a.name==='save'){set(o=>({...o,saved:[...o.saved,['New scenario','Bea Novak',o.sites,Math.ceil(36/o.sites),Math.ceil(36/o.sites)*o.cost]]}))}}}/></div>}
createRoot(document.getElementById('r')).render(<App/>);
