import { Button, IconButton, Input } from '@elabs-ai/components-ui';
import { Palette, Plus, X } from 'lucide-react';
import * as M from './model.mjs';
import { Tool, Pick } from './parts.jsx';
/** Four meanings, never a colour: the theme decides how each looks, in light and dark. */
export const TONES=[['attention','Needs attention'],['watch','Watch'],['good','Good'],['note','Note']];
const DAYS=[['today','today'],['week','in 7 days']];
const at=v=>v==='today'?'2026-12-17':v==='week'?'2026-12-24':v;
/** The first rule that matches a row decides its colour, so the order of the rules counts. */
export const tone=(rules,r)=>{for(const x of rules||[]){if(M.passes(r,{...x,value:at(x.value)}))return x}return null};
export function marks(rules,rows,cols){return rows.map(r=>{const x=tone(rules,r);if(!x||!cols.some(c=>c.key===x.key))return '';return x.scope==='cell'?`.grids td[data-grid-row="${r.id}"][data-grid-col="${x.key}"]`+`{background:var(--tone-${x.tone})}`:`.grids td[data-grid-row="${r.id}"]{background:var(--tone-${x.tone})}`}).join('\n')}
export function ColourTool({rules=[],set,cols,full,open,setOpen,ro}){const fresh=c=>({key:c.key,op:M.OPS(c)[0][0],value:M.listy(c)?M.optionsOf(c)[0]??'':M.kind(c)==='date'?'today':'',tone:'attention',scope:'row'});
 return <Tool label="Colour" icon={<Palette/>} on={rules.length>0} wide open={open} setOpen={setOpen}><div className="flex flex-col gap-3"><strong>Colour rows that need it</strong>{rules.length===0&&<p className="text-muted-foreground">For example, rows that are overdue. Everyone sees the same colours, in this view and everywhere the table appears.</p>}
  {rules.map((x,i)=>{const c=cols.find(c=>c.key===x.key);if(!c)return null;const up=q=>set(rules.map((y,j)=>j===i?{...y,...q}:y));return <div key={i} className="crule"><span className="cwhen">{i===0?'When':'Else when'}</span><Pick label="Column" className="w-32" value={x.key} set={k=>up(fresh(cols.find(c=>c.key===k)))} items={cols.map(c=>[c.key,c.label])}/><Pick label="Condition" className="w-28" value={x.op} set={op=>up({op})} items={M.OPS(c)}/>
   {x.op==='empty'?null:M.listy(c)?<Pick label="Value" className="flex-1" value={x.value} set={value=>up({value})} items={M.buckets(c,full).map(o=>[o,o])}/>:M.kind(c)==='date'?<Pick label="Value" className="flex-1" value={x.value} set={value=>up({value})} items={DAYS}/>:<Input aria-label="Value" className="flex-1 min-w-0" value={x.value} onChange={e=>up({value:e.target.value})}/>}
   <span className="cwhen">colour</span><Pick label="Colour" className="w-40" value={x.tone} set={tone=>up({tone})} items={TONES}/><Pick label="Where" className="w-32" value={x.scope} set={scope=>up({scope})} items={[['row','the row'],['cell','the cell']]}/><span className={'tswatch'} style={{background:`var(--tone-${x.tone})`}}/><IconButton label="Remove rule" size="icon-sm" variant="ghost" icon={<X/>} onClick={()=>set(rules.filter((_,j)=>j!==i))}/></div>})}
  {!ro&&rules.length<5&&<Button variant="ghost" size="sm" className="self-start" onClick={()=>set([...rules,fresh(cols.find(c=>M.kind(c)==='date')||cols.find(M.listy)||cols[0])])}><Plus/>Rule</Button>}</div></Tool>}
