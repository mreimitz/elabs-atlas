/* ---- placing a project by rule: no coordinates anywhere ----
 p={g:[{n,p:[{k,n}]}], l:[[from,to]] between group numbers, out:[{k,n,to}]} or {p:[..],l:[[k,k]]} without groups */
const reach=(n,l)=>{const a=Array.from({length:n},()=>new Set);l.forEach(([x,y])=>a[x].add(y));return a};
function rankOf(n,l){ // longest path; a link that closes a circle is drawn upwards and does not move anything
 const up=[],ok=[],to=reach(n,[]),sees=(a,b,s=new Set)=>a===b||[...to[a]].some(c=>!s.has(c)&&(s.add(c),sees(c,b,s)));
 l.forEach(([a,b])=>{if(a===b||to[a].has(b))return;if(sees(b,a))up.push([a,b]);else{to[a].add(b);ok.push([a,b])}});
 const r=Array(n).fill(0);for(let i=0;i<n;i++)ok.forEach(([a,b])=>{r[b]=Math.max(r[b],r[a]+1)});
 const far=(a,b,s=new Set)=>[...to[a]].some(c=>c!==b&&!s.has(c)&&(s.add(c),sees(c,b)));
 return{r,up,ok:ok.filter(([a,b])=>!far(a,b))}}
function bandsOf(p){const ix=Object.fromEntries(p.p.map((x,i)=>[x.k,i])),{r}=rankOf(p.p.length,p.l.map(e=>e.map(k=>ix[k]))),m=Math.max(...r);
 const t=m<1?1:m<2?2:3,b=Array.from({length:t},()=>[]);p.p.forEach((x,i)=>b[Math.min(t-1,Math.floor(r[i]/(m+1)*t))].push(x));
 const g=b.map((p,i)=>({n:t===1?'Everything':i===0?'Start here':i===t-1?'The base':'In the middle',p})).filter(x=>x.p.length);return{...p,g,l:g.slice(1).map((_,i)=>[i,i+1])}}
function place(p,o={}){if(!p.g)p=bandsOf(p);
 const W=o.W||950,H=o.H||510,tall=W<500,names=[...p.g.flatMap(g=>g.p.map(x=>x.n)),...(p.out||[]).map(x=>x.n)],LONG=tall?13:16,T=o.t||(names.some(n=>n.length>LONG)?86:68),MIN=tall?148:158,gx=tall?10:14,gy=12,pad=12,head=30,gap=tall?30:34,out=p.out||[],ox=!tall&&out.length?186:0,oy=tall&&out.length?T+gap:0;
 const {r,up,ok}=rankOf(p.g.length,p.l),R=[];p.g.forEach((g,i)=>(R[r[i]]??=[]).push(i));
 const nxt=ok.filter(([a,b])=>r[b]===r[a]+1),skip=ok.filter(([a,b])=>r[b]>r[a]+1),gl=skip.length?10+skip.length*7:0,gr=up.length?10+up.length*7:0;
 const bw=W-ox-gl-gr,rows=[];
 R.forEach(gs=>{ // groups of one rank share a row while every tile keeps its width, else they stack
  let cur=[],free=bw;const need=g=>Math.min(p.g[g].p.length,1)*MIN+2*pad;gs.forEach(g=>{const w=Math.max(need(g),0);if(cur.length&&(tall||free-w-gx<0)){rows.push(cur);cur=[];free=bw}cur.push(g);free-=w+gx});rows.push(cur)});
 const lay=(row,lim)=>{const n=row.length,cap=Math.floor((bw-(n-1)*gx-n*2*pad+n*gx)/(MIN+gx)),cnt=row.map(g=>Math.min(p.g[g].p.length,lim[g]));
  const c=cnt.map(()=>1);let left=cap-n;while(left>0){let b=-1,v=1;cnt.forEach((x,i)=>{const q=Math.ceil(x/c[i]);if(c[i]<x&&q>v){v=q;b=i}});if(b<0)break;c[b]++;left--}
  const rs=Math.max(...cnt.map((x,i)=>Math.ceil(x/c[i])));return{c,cnt,rs,h:head+rs*T+(rs-1)*gy+pad}};
 const lim=p.g.map(g=>g.p.length),tot=()=>oy+rows.reduce((s,x)=>s+lay(x,lim).h,0)+(rows.length-1)*gap;
 while(!tall&&!o.nofold&&tot()>H*1.12){let best=null;rows.forEach(x=>{const l=lay(x,lim);if(l.rs>1&&(!best||l.rs>best.l.rs))best={x,l}});if(!best)break;best.x.forEach((g,i)=>{lim[g]=Math.min(lim[g],best.l.c[i]*(best.l.rs-1))})}
 const zones=[],tiles=[],paths=[],Z={},inner=q=>{const row=rows.find(x=>x.includes(q.to));return row&&row[0]!==q.to};let y=oy+(!tall&&out.some(q=>inner(q)&&rows[0].includes(q.to))?20:0);
 rows.forEach((row,ri)=>{const l=lay(row,lim),used=l.c.reduce((a,b)=>a+b,0),tw=Math.min(tall?999:p.g.length===1?230:214,(bw-(row.length-1)*gx-row.length*2*pad-(used-row.length)*gx)/used);
  let x=ox+gl;const full=l.c.map(c=>c*tw+(c-1)*gx+2*pad),spare=bw-full.reduce((a,b)=>a+b,0)-(row.length-1)*gx;
  row.forEach((g,i)=>{const w=full[i]+spare/row.length,G=p.g[g],k=G.p.length,fold=lim[g]<k,show=fold?lim[g]-1:k;
   Z[g]={x,y,w,h:l.h,ri};zones.push({g,x,y,w,h:l.h,n:G.n,all:k});
   const last=show+(fold?1:0),c=l.c[i];for(let j=0;j<last;j++){const rw=Math.floor(j/c),inrow=Math.min(c,last-rw*c),x0=x+(w-inrow*tw-(inrow-1)*gx)/2;
    tiles.push({x:x0+(j%c)*(tw+gx),y:y+head+rw*(T+gy),w:tw,h:T,g,...(fold&&j===show?{more:k-show}:{k:G.p[j].k,n:G.p[j].n})})}
   x+=w+gx});y+=l.h+gap});
 const h=y-gap,right=ox+gl+bw;
 // arrows between groups only
 const outN={},inN={};nxt.forEach(e=>{(outN[e[0]]??=[]).push(e);(inN[e[1]]??=[]).push(e)});
 const cx=g=>Z[g].x+Z[g].w/2,sp=(g,l,e,by)=>cx(g)+(l.sort((a,b)=>cx(a[by])-cx(b[by])).indexOf(e)-(l.length-1)/2)*24;const lane={};
 nxt.forEach(e=>{const[a,b]=e,A=Z[a],B=Z[b],x1=sp(a,outN[a],e,1),x2=sp(b,inN[b],e,0),y1=A.y+A.h,y2=B.y;if(B.ri-A.ri>1&&Math.abs(x1-x2)>=0&&rows.length){const gxx=ox+gl-6;if(rows.slice(A.ri+1,B.ri).length){paths.push({d:`M${A.x} ${A.y+16}H${gxx}V${B.y+16}H${B.x-1}`,a,b});return}}
  if(Math.abs(x1-x2)<14){const x=Math.max(B.x+14,Math.min(B.x+B.w-14,x1));paths.push({d:`M${x} ${y1}V${y2-1}`,a,b})}else{const i=lane[A.ri]=(lane[A.ri]??-1)+1,m=y1+gap/2+((i%3)-1)*6;paths.push({d:`M${x1} ${y1}V${m}H${x2}V${y2-1}`,a,b})}});
 skip.forEach(([a,b],i)=>{const A=Z[a],B=Z[b],x=ox+gl-8-i*7;paths.push({d:`M${A.x} ${A.y+14+i*4}H${x}V${B.y+14+i*4}H${B.x-1}`,a,b,skip:1})});
 up.forEach(([a,b],i)=>{const A=Z[a],B=Z[b],x=right+8+i*7;paths.push({d:`M${A.x+A.w} ${A.y+14+i*4}H${x}V${B.y+14+i*4}H${B.x+B.w+1}`,a,b,up:1})});
 // things outside the project stand left of the group they reach, or on top of a phone
 const outs=[],seen={};out.forEach((q,i)=>{if(tall){const w=(W-(out.length-1)*gx)/out.length,x=i*(w+gx);outs.push({...q,x,y:0,w,h:T});const B=Z[q.to];if(B&&B.ri===0)paths.push({d:`M${x+w/2} ${T}V${B.y-1}`,out:1});return}
  const B=Z[q.to],j=seen[q.to]=(seen[q.to]??-1)+1;outs.push({...q,x:0,y:0,w:150,h:T,want:B.y+B.h/2-T/2,B})});
 if(!tall&&outs.length){outs.sort((a,b)=>a.want-b.want);let yy=0;const by={};outs.forEach(q=>(by[q.to]??=[]).push(q));Object.values(by).forEach(l=>l.forEach((q,i)=>q.want=q.B.y+q.B.h/2-T/2+(i-(l.length-1)/2)*(T+gy)));outs.sort((a,b)=>a.want-b.want).forEach(q=>{q.y=Math.max(yy,q.want);yy=q.y+T+gy});const over=yy-gy-h;if(over>0)for(let i=outs.length-1,m=h-T;i>=0;i--){outs[i].y=Math.max(0,Math.min(outs[i].y,m));m=outs[i].y-T-gy}
  outs.forEach((q,i)=>{const B=q.B,ym=q.y+T/2;if(inner(q)){const x=B.x+30+i*12,yt=B.y-(B.ri?gap/2+4:12)+i%3*3;paths.push({d:`M150 ${ym}H${164+i*5%15}V${yt}H${x}V${B.y-1}`,out:1});delete q.B;return}const yt=Math.max(B.y+12,Math.min(B.y+B.h-12,ym));paths.push({d:Math.abs(ym-yt)<1?`M150 ${ym}H${B.x-1}`:`M150 ${ym}H${164+i*5%15}V${yt}H${B.x-1}`,out:1});delete q.B})}
 return{w:W,h,zones,tiles,outs,paths}}
