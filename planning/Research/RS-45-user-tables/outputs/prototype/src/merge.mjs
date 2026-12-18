/** Undo touches your own changes only: takes the difference from -> to and applies it to what is there now. A cell that someone else changed since stays theirs. */
const eq=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
export function merge(live,from,to){const L=live.tables,F=from.tables,T=to.tables,out={...L};let kept=0;
 for(const id of new Set([...Object.keys(F),...Object.keys(T)])){const f=F[id],t=T[id],l=L[id];if(f===t)continue;if(!t){delete out[id];continue}if(!f||!l){out[id]=t;continue}
  const n={...l};for(const k of new Set([...Object.keys(f),...Object.keys(t)]))if(k!=='rows'&&!eq(f[k],t[k])){if(t[k]===undefined)delete n[k];else n[k]=t[k]}
  if(f.rows!==t.rows){const fm=new Map(f.rows.map(r=>[r.id,r])),tm=new Map(t.rows.map(r=>[r.id,r]));
   let rows=l.rows.filter(r=>tm.has(r.id)||!fm.has(r.id)).map(r=>{const a=fm.get(r.id),b=tm.get(r.id);if(!a||!b||a===b)return r;const q={...r};for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(!eq(a[k],b[k])){if(eq(r[k],a[k])){if(b[k]===undefined)delete q[k];else q[k]=b[k]}else kept++}return q});
   const has=new Set(rows.map(r=>r.id));t.rows.forEach((r,i)=>{if(fm.has(r.id)||has.has(r.id))return;let j=-1;for(let k=i-1;k>=0&&j<0;k--)j=rows.findIndex(x=>x.id===t.rows[k].id);rows=[...rows.slice(0,j+1),r,...rows.slice(j+1)];has.add(r.id)});
   const both=x=>x.filter(r=>fm.has(r.id)&&tm.has(r.id)).map(r=>r.id).join();if(both(f.rows)!==both(t.rows)){const pos=new Map(t.rows.map((r,i)=>[r.id,i]));const known=rows.filter(r=>pos.has(r.id)).sort((a,b)=>pos.get(a.id)-pos.get(b.id));let i=0;rows=rows.map(r=>pos.has(r.id)?known[i++]:r)}
   n.rows=rows}
  out[id]=n}
 const o={...live,tables:out};for(const k of Object.keys({...from,...to}))if(k!=='tables'&&k!=='waiting'&&!eq(from[k],to[k]))o[k]=to[k];return {state:o,kept}}
