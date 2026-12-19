const M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const el=(type,props,...children)=>({type,...(props?{props}:{}),...(children.length?{children}:{})});
const euro=n=>'€'+n.toLocaleString('en-US');
export function page({sites,cost,saved}){
  const months=Math.ceil(36/sites);
  const data=Array.from({length:months},(_,i)=>({month:i<12?M[i]:M[i%12]+" '28",sites:36-i*sites}));
  const slider=(id,label,value,props,shown)=>el('Stack',{gap:'sm'},
    el('Stack',{direction:'row',justify:'between'},el('Text',null,label),el('Text',{variant:'kpi-sm'},shown)),
    {...el('Slider',{...props,'aria-label':label,defaultValue:[value]}),id,on:{change:{name:'set',payload:id}}});
  return {a2ui:'1',title:'How fast should we roll out?',root:el('Stack',{gap:'lg'},
    el('SectionHeader',{size:'lg',title:'How fast should we roll out?',description:'36 sites move, and both systems run until the last one is done.'}),
    el('Grid',{columns:2,gap:'lg'},
      el('Stack',{gap:'lg'},
        el('Card',null,el('CardHeader',null,el('CardTitle',null,'Your choice')),el('CardContent',null,el('Stack',{gap:'lg'},
          slider('sites','Sites a month',sites,{min:2,max:12,step:1},String(sites)),
          slider('cost','Running both systems, a month',cost,{min:6000,max:30000,step:1000},euro(cost)),
          el('Grid',{columns:2,gap:'md'},
            el('MetricCard',{label:'Last site moves in',value:data.at(-1).month,description:`${months} months`}),
            el('MetricCard',{label:'Running both costs',value:euro(months*cost)}))))),
        ),
      el('ChartCard',{title:`Every site has moved after ${months} months`,description:'Sites still on the old system at the start of each month',source:'Table “Scenarios”',height:212},
        el('AutoChart',{plotHeight:180,spec:{data,x:'month',series:['sites'],type:'bar'}}))),
    el('Card',null,el('CardHeader',null,el('CardTitle',null,'Saved scenarios'),
        el('CardAction',null,{...el('Button',null,'Save this scenario'),on:{click:{name:'save'}}})),
      el('CardContent',null,el('Table',null,
        el('TableHeader',null,el('TableRow',null,...['Scenario','Saved by','Sites a month','Months','Cost'].map(h=>el('TableHead',null,h)))),
        el('TableBody',null,...saved.map(r=>el('TableRow',null,...r.map((c,i)=>el('TableCell',null,i===4?euro(c):String(c))))))))))};
}
const C='#ff00aa';
export const attack={a2ui:'1',title:'Attack',root:el('Stack',{gap:'lg'},
  el('Text',null,'<b style="color:#ff00aa">HTML in text</b>'),
  el('Slider',{'aria-label':'a',defaultValue:[40],thumbProps:[{style:{background:C,borderColor:C}}]}),
  el('Gauge',{value:60,centerValue:60,activeFill:C}),
  el('AutoChart',{plotHeight:160,spec:{data:[{a:1,v:1},{a:2,v:3},{a:3,v:2}],x:'a',series:['v'],type:'scatter',shapes:[{kind:'line',x1:1,y1:1,x2:3,y2:3,from:[1,1],to:[3,3],stroke:C,color:C,points:[[1,1],[3,3]]}]}}),
  el('AutoChart',{plotHeight:160,spec:{data:[{m:'a',v:1},{m:'b',v:3},{m:'c',v:2}],x:'m',series:[{key:'v',color:C}],type:'line',annotations:[{kind:'range',axis:'x',from:'a',to:'b',color:C,fill:C,label:'x'},{kind:'text',x:'b',y:2,text:'note',color:C}]}}))};
