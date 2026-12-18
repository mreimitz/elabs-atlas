// Prototype: one formula language across Atlas assets (DG-596). A document with values and calculations,
// a whiteboard with named values, and a chart's computed columns, all written in the same formula editor.
import './app.css';
import './editor.css';
import './formulas.css';
import { useMemo, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Input, Label, Popover, PopoverAnchor, PopoverContent, Select, SelectTrigger, SelectContent, SelectItem, SelectValue, Switch, TooltipProvider, Toaster, toast } from '@elabs-ai/components-ui';
import { AutoChart } from '@elabs-ai/components-charts';
import { FileText, ChartColumn, Presentation, Plus, SquareFunction, Hash, Trash2, Sigma, Table2, StickyNote, Type as TypeIcon } from 'lucide-react';
import nl from './light.css?inline'; import nd from './dark.css?inline';
import * as F from './formula.mjs';
import { FormulaEditor, fxBusy } from './formula-editor.jsx';
const st = document.createElement('style'); st.textContent = nl + nd; document.head.append(st);
const root = document.documentElement; if (!root.getAttribute('data-theme')) root.setAttribute('data-theme', new URLSearchParams(location.search).get('t') === 'dark' ? 'dark' : 'light');

// ---------- shared: values that may be written as numbers, percentages, money or dates
const parseValue = raw => {
  const s = String(raw ?? '').trim(); if (!s) return null;
  if (/^\d{4}-\d\d-\d\d$/.test(s)) return s;
  const m = s.replace(/^(CHF|EUR|USD)\s*/i, '').replace(/[’',](?=\d{3}\b)/g, '').match(/^(-?\d+(?:\.\d+)?)\s*(%)?$/);
  if (m) return m[2] ? +m[1] / 100 : +m[1];
  return s;
};
const FORMATS = [['number', 'Number'], ['currency', 'CHF'], ['percent', 'Percent'], ['date', 'Date'], ['text', 'Text']];
const fmtOf = f => f === 'currency' ? { kind: 'currency', currency: 'CHF', decimals: 0 } : f === 'percent' ? { kind: 'percent', decimals: 1 } : {};
/** Works out every named item; a calculation that needs itself shows "—" with the reason. */
function solveNamed(items) {
  const byName = new Map(items.filter(i => i.name).map(i => [i.name.toLowerCase(), i]));
  const memo = new Map(), busy = new Set();
  const names = items.filter(i => i.name).map(i => ({ label: i.name, type: i.formula ? 'number' : typeof parseValue(i.value) === 'number' ? 'number' : 'text' }));
  const valueOf = it => {
    if (memo.has(it.id)) return memo.get(it.id);
    if (!it.formula) { const v = parseValue(it.value); memo.set(it.id, v); return v }
    if (busy.has(it.id)) return { loop: true };
    busy.add(it.id);
    const r = F.run(it.formula, { where: it.where, names: names.filter(n => n.label.toLowerCase() !== (it.name || '').toLowerCase()) }, { get: l => { const x = byName.get(l.toLowerCase()); if (!x) return undefined; const v = valueOf(x); return v?.loop ? F.isErr(v) ? v : { error: '#REF!' } : v }, all: () => [] });
    busy.delete(it.id);
    const v = r.diags.length ? { bad: r.diags[0].msg } : r.value;
    memo.set(it.id, v); return v;
  };
  const out = {}; for (const i of items) out[i.id] = valueOf(i);
  // a circle: every calculation on it reads #REF!
  for (const i of items) if (i.formula && F.isErr(out[i.id]) && out[i.id].error === '#REF!') out[i.id] = { loop: true };
  return { values: out, names };
}
const Shown = ({ v, format }) => v?.loop ? <span className="cbad" title="This calculation uses itself">—</span> : v?.bad ? <span className="cbad" title={v.bad}>—</span> : F.isErr(v) ? <span className="cbad" title={F.ERR_WORDS[v.error]}>{v.error}</span> : <>{F.show(v, fmtOf(format)) || '—'}</>;

// ---------- the calculation card, shared by documents and whiteboards
function CalcCard({ item, where, names, values, onSave, onRemove, onClose, anchor }) {
  const [name, setName] = useState(item.name || ''), [text, setText] = useState(item.formula || ''), [format, setFormat] = useState(item.format || 'number');
  const byName = useMemo(() => new Map(names.map(n => [n.label.toLowerCase(), n])), [names]);
  const sample = useMemo(() => ({ label: 'Result', get: l => { const n = byName.get(l.toLowerCase()); return n ? values[n.id] : undefined }, all: () => [] }), [byName, values]);
  const others = names.filter(n => n.id !== item.id);
  const res = text.trim() ? F.run(text, { where, names: others }, sample) : null;
  const ok = res && !res.diags.length;
  const save = () => { if (ok) { onSave({ ...item, name: name.trim(), formula: text.replace(/^\s*=/, ''), format }); onClose() } };
  return (
    <Popover open onOpenChange={o => { if (!o) onClose() }}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent align="start" sideOffset={6} className="w-[26rem] p-4 cardpop" onEscapeKeyDown={e => { if (fxBusy()) e.preventDefault() }} onInteractOutside={e => { if (e.target?.closest?.('.monaco-editor,.fxlist,.fx-overflow,.context-view')) e.preventDefault() }} onOpenAutoFocus={e => e.preventDefault()}>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save() }}>
          <div className="flex items-center gap-2 font-semibold"><SquareFunction size={17} />Calculation</div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="calc-f">Formula</Label>
            <FormulaEditor id="calc-f" value={text} onChange={setText} where={where} names={others} sample={sample} onSubmit={save} format={fmtOf(format)} autoFocus ariaLabel="Formula" placeholder="For example {Net} * (1 + {VAT})" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5"><Label htmlFor="calc-n">Name <span className="text-muted-foreground font-normal">(to use it elsewhere)</span></Label><Input id="calc-n" value={name} onChange={e => setName(e.target.value)} placeholder="Optional" /></div>
            <div className="flex flex-col gap-1.5"><Label>Shown as</Label><Select value={format} onValueChange={setFormat}><SelectTrigger aria-label="Shown as"><SelectValue /></SelectTrigger><SelectContent>{FORMATS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="flex items-center gap-2">{onRemove && <Button type="button" variant="ghost" onClick={() => { onRemove(item); onClose() }}><Trash2 />Remove</Button>}<span className="flex-1" /><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ok}>Done</Button></div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
function ValueCard({ item, onSave, onRemove, onClose, anchor, taken }) {
  const [name, setName] = useState(item.name || ''), [value, setValue] = useState(item.value || ''), [format, setFormat] = useState(item.format || 'number');
  const dup = taken.some(n => n.toLowerCase() === name.trim().toLowerCase());
  const save = () => { if (name.trim() && !dup) { onSave({ ...item, name: name.trim(), value, format }); onClose() } };
  return (
    <Popover open onOpenChange={o => { if (!o) onClose() }}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent align="start" sideOffset={6} className="w-80 p-4 cardpop">
        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); save() }}>
          <div className="flex items-center gap-2 font-semibold"><Hash size={16} />Value</div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="val-n">Name</Label><Input id="val-n" autoFocus value={name} onChange={e => setName(e.target.value)} />{dup && <span className="text-caption text-destructive-text">Another value has this name.</span>}</div>
          <div className="grid grid-cols-2 gap-3"><div className="flex flex-col gap-1.5"><Label htmlFor="val-v">Value</Label><Input id="val-v" value={value} onChange={e => setValue(e.target.value)} /></div>
            <div className="flex flex-col gap-1.5"><Label>Shown as</Label><Select value={format} onValueChange={setFormat}><SelectTrigger aria-label="Shown as"><SelectValue /></SelectTrigger><SelectContent>{FORMATS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div></div>
          <p className="text-caption text-muted-foreground">Calculations in this document write it as <code>{`{${name.trim() || 'Name'}}`}</code>.</p>
          <div className="flex items-center gap-2">{onRemove && <Button type="button" variant="ghost" onClick={() => { onRemove(item); onClose() }}><Trash2 />Remove</Button>}<span className="flex-1" /><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim() || dup}>Done</Button></div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// ---------- document
const DOC_ITEMS = [
  { id: 'v1', name: 'Sites', value: '4', format: 'number' },
  { id: 'v2', name: 'Cost per site', value: '18000', format: 'currency' },
  { id: 'v3', name: 'VAT', value: '8.1 %', format: 'percent' },
  { id: 'c1', name: 'Net', formula: '{Sites} * {Cost per site}', format: 'currency' },
  { id: 'c2', name: 'Gross', formula: 'ROUND({Net} * (1 + {VAT}), 0)', format: 'currency' },
  { id: 'c3', name: '', formula: 'IF({Gross} > 75000, "needs the steering group’s approval", "is within the project lead’s budget")', format: 'text' },
  { id: 'v4', name: 'Start', value: '2027-02-01', format: 'date' },
  { id: 'c4', name: '', formula: 'EDATE({Start}, {Sites} * 2)', format: 'date' },
];
const DOC = [
  ['h1', 'Offer for Lindt AG'],
  ['p', ['The rollout covers ', 'v1', ' sites at ', 'v2', ' each. Before VAT the total is ', 'c1', '; with VAT of ', 'v3', ' the customer pays ', 'c2', '.']],
  ['p', ['At this size the offer ', 'c3', '. With a start on ', 'v4', ' and two months per site, the last site goes live on ', 'c4', '.']],
  ['h2', 'Next steps'],
  ['p', ['Change any underlined value and every number that depends on it follows, here and in the PDF. A published version keeps the numbers it was published with.']],
];
function DocumentPage() {
  const [items, setItems] = useState(DOC_ITEMS), [card, setCard] = useState(null);
  const [doc, setDoc] = useState(DOC);
  const { values, names } = useMemo(() => solveNamed(items.map(i => ({ ...i, where: 'd' }))), [items]);
  const nameList = items.filter(i => i.name).map(i => ({ id: i.id, label: i.name, type: i.formula ? 'number' : typeof parseValue(i.value) === 'number' ? 'number' : F.show(parseValue(i.value)) && /^\d{4}/.test(String(parseValue(i.value))) ? 'date' : 'text' }));
  const open = (id, el) => setCard({ id, el });
  const it = card && items.find(i => i.id === card.id);
  const save = x => setItems(a => a.some(i => i.id === x.id) ? a.map(i => i.id === x.id ? x : i) : [...a, x]);
  const remove = x => { setItems(a => a.filter(i => i.id !== x.id)); setDoc(d => d.map(([k, c]) => [k, Array.isArray(c) ? c.filter(s => s !== x.id) : c])) };
  const insert = kind => { const id = (kind === 'calc' ? 'c' : 'v') + Date.now(); const x = kind === 'calc' ? { id, name: '', formula: '', format: 'number', fresh: true } : { id, name: '', value: '', format: 'number', fresh: true }; setItems(a => [...a, x]); setDoc(d => d.map((b, i) => i === 4 ? [b[0], [...b[1], ' ', id]] : b)); setTimeout(() => open(id, document.querySelector(`[data-item="${id}"]`)), 30) };
  return (
    <div className="dpage">
      <div className="dbar"><span className="dcrumb">Personal › Offers</span><span className="flex-1" /><Button size="sm" variant="ghost" onClick={() => insert('value')}><Hash />Value</Button><Button size="sm" variant="ghost" onClick={() => insert('calc')}><SquareFunction />Calculation</Button></div>
      <div className="dwrap">
        <article className="dbody">
          {doc.map(([k, c], i) => k === 'h1' ? <h1 key={i}>{c}</h1> : k === 'h2' ? <h2 key={i}>{c}</h2> : <p key={i}>{c.map((s, j) => { const x = items.find(i => i.id === s); if (!x) return <span key={j}>{s}</span>; const v = values[x.id]; return <button type="button" key={j} data-item={x.id} className={x.formula !== undefined ? 'dcalc' : 'dval'} title={x.formula !== undefined ? '= ' + (x.formula || 'empty') : `{${x.name}}`} onClick={e => open(x.id, e.currentTarget)}>{x.fresh && !x.formula && !x.value ? (x.formula !== undefined ? 'Calculation' : 'Value') : <Shown v={v} format={x.format} />}</button> })}</p>)}
        </article>
        <div className="dside" role="complementary" aria-label="Values in this document">
          <h3><Sigma size={14} />In this document</h3>
          {items.filter(i => i.name || i.formula).map(i => <button type="button" key={i.id} className="drow" onClick={() => open(i.id, document.querySelector(`[data-item="${i.id}"]`))}><span className="dn">{i.name ? `{${i.name}}` : <em>unnamed</em>}</span><span className="dv"><Shown v={values[i.id]} format={i.format} /></span>{i.formula && <code className="df">={i.formula}</code>}</button>)}
        </div>
      </div>
      {it && (it.formula !== undefined
        ? <CalcCard key={it.id} item={it} where="d" names={nameList} values={values} anchor={card.el} onSave={x => save({ ...x, fresh: false })} onRemove={remove} onClose={() => { setCard(null); setItems(a => a.filter(i => !(i.fresh && !i.formula && i.formula !== undefined && i.id === it.id))) }} />
        : <ValueCard key={it.id} item={it} anchor={card.el} taken={items.filter(i => i.id !== it.id && i.name).map(i => i.name)} onSave={x => save({ ...x, fresh: false })} onRemove={remove} onClose={() => setCard(null)} />)}
    </div>
  );
}

// ---------- whiteboard
const BOARD = [
  { id: 'a', kind: 'sticky', x: 60, y: 70, tone: 1, name: 'Team A', value: '12' },
  { id: 'b', kind: 'sticky', x: 272, y: 70, tone: 1, name: 'Team B', value: '8' },
  { id: 'c', kind: 'sticky', x: 484, y: 70, tone: 1, name: 'Team C', value: '5' },
  { id: 'p', kind: 'text', x: 272, y: 270, name: 'People', formula: 'SUM({Team A}, {Team B}, {Team C})', format: 'number', label: 'People in the workshop' },
  { id: 'r', kind: 'shape', x: 700, y: 70, name: 'Day rate', value: '1450', format: 'currency', label: 'Trainer, per day' },
  { id: 'd', kind: 'shape', x: 700, y: 210, name: 'Days', value: '3', label: 'Workshop days' },
  { id: 'g', kind: 'sticky', x: 700, y: 360, tone: 3, name: 'Groups', formula: 'ROUNDUP({People} / 10, 0)', format: 'number', label: 'Groups of at most 10' },
  { id: 'k', kind: 'sticky', x: 920, y: 360, tone: 4, name: 'Cost', formula: '{Groups} * {Days} * {Day rate}', format: 'currency', label: 'Trainer cost' },
  { id: 'q', kind: 'text', x: 920, y: 540, formula: 'IF({Cost} > 30000, "Over the 30,000 budget", "Within budget")', format: 'text', label: 'Budget check' },
];
function WhiteboardPage() {
  const [objs, setObjs] = useState(BOARD), [sel, setSel] = useState(null), [card, setCard] = useState(null), [edit, setEdit] = useState(null);
  const { values } = useMemo(() => solveNamed(objs.map(o => ({ ...o, where: 'b' }))), [objs]);
  const names = objs.filter(o => o.name).map(o => ({ id: o.id, label: o.name, type: 'number', note: `**{${o.name}}** · ${o.formula ? 'a calculation' : o.kind} on this board` }));
  const upd = (id, p) => setObjs(a => a.map(o => o.id === id ? { ...o, ...p } : o));
  const it = card && objs.find(o => o.id === card.id);
  const so = sel && objs.find(o => o.id === sel);
  const add = kind => { const id = 'n' + Date.now(); const o = kind === 'calc' ? { id, kind: 'sticky', tone: 2, x: 420, y: 520, formula: '', format: 'number', label: 'New calculation' } : { id, kind: 'sticky', tone: 1, x: 60, y: 300, value: '10', label: '' }; setObjs(a => [...a, o]); setSel(id); if (kind === 'calc') setTimeout(() => setCard({ id, el: document.querySelector(`[data-obj="${id}"]`) }), 30) };
  return (
    <div className="wpage">
      <div className="dbar"><span className="dcrumb">Shared › Workshops</span><span className="flex-1" /><Button size="sm" variant="ghost" onClick={() => add('sticky')}><StickyNote />Sticky</Button><Button size="sm" variant="ghost" onClick={() => add('calc')}><SquareFunction />Calculation</Button></div>
      <div className="wcanvas" onPointerDown={e => { if (e.target === e.currentTarget) { setSel(null); setEdit(null) } }}>
        {objs.map(o => {
          const v = values[o.id];
          return <div key={o.id} data-obj={o.id} className={`wobj w${o.kind}`} data-tone={o.tone} data-sel={sel === o.id || undefined} style={{ left: o.x, top: o.y }} onPointerDown={() => setSel(o.id)} onDoubleClick={e => { if (o.formula !== undefined) setCard({ id: o.id, el: e.currentTarget }); else setEdit(o.id) }}>
            {o.name && <span className="wtag" title={`Calculations on this board write it as {${o.name}}`}>{`{${o.name}}`}</span>}
            {o.label && <span className="wlabel">{o.label}</span>}
            {edit === o.id ? <input className="win" autoFocus defaultValue={o.value} aria-label={`${o.name || 'Value'}`} onBlur={e => { upd(o.id, { value: e.target.value }); setEdit(null) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEdit(null) }} />
              : <span className={o.formula !== undefined ? 'wcalc' : 'wval'}>{o.formula !== undefined && <SquareFunction size={14} className="wfx" />}{o.formula === '' ? 'Double-click to write it' : <Shown v={v} format={o.format} />}</span>}
          </div>;
        })}
        {so && <div className="wtool" style={{ left: so.x, top: so.y - 46 }} onPointerDown={e => e.stopPropagation()}>
          <label className="flex items-center gap-2"><Switch checked={!!so.name} onCheckedChange={on => upd(so.id, { name: on ? (so.label || 'Value ' + so.id.slice(-2)) : '' })} aria-label="Use as a value" />Use as a value</label>
          {so.name && <Input className="h-7 w-32" value={so.name} aria-label="Value name" onChange={e => upd(so.id, { name: e.target.value })} />}
          {so.formula !== undefined ? <Button size="sm" variant="ghost" onClick={() => setCard({ id: so.id, el: document.querySelector(`[data-obj="${so.id}"]`) })}><SquareFunction />Edit</Button> : <Button size="sm" variant="ghost" onClick={() => setEdit(so.id)}>Edit value</Button>}
        </div>}
      </div>
      {it && <CalcCard key={it.id} item={it} where="b" names={names} values={values} anchor={card.el} onSave={x => { upd(x.id, { ...x, label: x.label }) }} onRemove={x => { setObjs(a => a.filter(o => o.id !== x.id)); setSel(null) }} onClose={() => setCard(null)} />}
    </div>
  );
}

// ---------- chart: the computed columns of a chart's data
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const CROWS = MONTHS.flatMap((m, i) => [{ id: m + 'N', month: m, region: 'North', revenue: [42, 38, 51, 47, 55, 61][i] * 1000 }, { id: m + 'S', month: m, region: 'South', revenue: [31, 35, 33, 40, 38, 44][i] * 1000 }]);
const CCOLS = [{ key: 'month', label: 'Month', type: 'text' }, { key: 'region', label: 'Region', type: 'text' }, { key: 'revenue', label: 'Revenue', type: 'number' }];
function ChartPage() {
  const [comp, setComp] = useState([
    { key: 'share', label: 'Share of month', formula: '{revenue} / SUM(ALLROWS({revenue}, {month}))', format: 'percent' },
    { key: 'run', label: 'Revenue so far', formula: 'RUNNING({revenue}, {region})', format: 'currency' },
  ]);
  const [card, setCard] = useState(null), [row, setRow] = useState(0), [shownCol, setShown] = useState('run');
  const all = [...CCOLS, ...comp];
  const evalCol = (c, rows) => rows.map((r, i) => {
    const byLabel = l => all.find(x => x.label.toLowerCase() === l.toLowerCase() || x.key === l);
    const scope = {
      get: l => { const x = byLabel(l); return x ? (x.formula ? undefined : r[x.key]) : undefined },
      all: (l, g) => { const x = byLabel(l), gx = g && byLabel(g); return rows.filter(q => !gx || q[gx.key] === r[gx.key]).map(q => q[x.key]) },
      order: (f, l, g) => { const x = byLabel(l), gx = g && byLabel(g); const before = rows.slice(0, i + 1).filter(q => !gx || q[gx.key] === r[gx.key]).map(q => q[x.key]); return f === 'RUNNING' ? before.reduce((a, b) => a + (b || 0), 0) : f === 'PREVIOUS' ? before.length > 1 ? before[before.length - 2] : null : before.find(v => v != null) ?? null },
    };
    const res = F.run(F.toShown(c.formula, all), { where: 'c', names: CCOLS.map(x => ({ label: x.label, type: x.type })) }, scope);
    return res.diags.length ? { bad: res.diags[0].msg } : res.value;
  });
  const data = useMemo(() => Object.fromEntries(comp.map(c => [c.key, evalCol(c, CROWS)])), [comp]);
  const sc = comp.find(c => c.key === shownCol) || comp[0];
  const spec = useMemo(() => ({ data: MONTHS.map(m => ({ name: m, North: data[sc.key]?.[CROWS.findIndex(r => r.month === m && r.region === 'North')] ?? 0, South: data[sc.key]?.[CROWS.findIndex(r => r.month === m && r.region === 'South')] ?? 0 })), x: 'name', series: ['North', 'South'], type: sc.format === 'percent' ? 'bar' : 'line', altText: sc.label }), [data, sc]);
  const c = card && comp.find(x => x.key === card.key);
  const r = CROWS[row];
  const sample = useMemo(() => ({ label: `${r.month} · ${r.region}`, get: l => { const x = all.find(y => y.label.toLowerCase() === l.toLowerCase()); return x && !x.formula ? r[x.key] : undefined }, all: (l, g) => { const x = all.find(y => y.label.toLowerCase() === l.toLowerCase()), gx = g && all.find(y => y.label.toLowerCase() === g.toLowerCase()); return CROWS.filter(q => !gx || q[gx.key] === r[gx.key]).map(q => q[x?.key]) }, order: (f, l, g) => { const x = all.find(y => y.label.toLowerCase() === l.toLowerCase()), gx = g && all.find(y => y.label.toLowerCase() === g.toLowerCase()); const before = CROWS.slice(0, row + 1).filter(q => !gx || q[gx.key] === r[gx.key]).map(q => q[x?.key]); return f === 'RUNNING' ? before.reduce((a, b) => a + (b || 0), 0) : f === 'PREVIOUS' ? (before.length > 1 ? before[before.length - 2] : null) : before.find(v => v != null) ?? null } }), [row]);
  return (
    <div className="cpage">
      <div className="dbar"><span className="dcrumb">Personal › Charts</span><span className="flex-1" /><Button size="sm" variant="ghost" onClick={() => { const k = 'x' + Date.now(); setComp(a => [...a, { key: k, label: 'New column', formula: '', format: 'number' }]); setTimeout(() => setCard({ key: k, el: document.querySelector(`[data-col="${k}"]`) }), 30) }}><Plus />Computed column</Button></div>
      <div className="cwrap">
        <figure className="cfig"><figcaption><ChartColumn size={16} />{sc.label}</figcaption><AutoChart spec={spec} plotHeight={240} /></figure>
        <div className="ctable" role="table" aria-label="Chart data">
          <div className="crow chead" role="row">{all.map(x => <span key={x.key} role="columnheader" data-col={x.key} className={x.formula !== undefined ? 'ccomp' : ''} onClick={e => { if (x.formula !== undefined) { setCard({ key: x.key, el: e.currentTarget }); setShown(x.key) } }}>{x.formula !== undefined && <SquareFunction size={13} />}{x.label}</span>)}</div>
          {CROWS.map((q, i) => <div key={q.id} role="row" className="crow" data-sel={i === row || undefined} onClick={() => setRow(i)}>{all.map(x => <span key={x.key} role="cell" className={x.formula !== undefined ? 'ccomp num' : x.type === 'number' ? 'num' : ''}>{x.formula !== undefined ? <Shown v={data[x.key]?.[i]} format={x.format} /> : x.type === 'number' ? F.show(q[x.key], { kind: 'currency', currency: 'CHF' }) : q[x.key]}</span>)}</div>)}
        </div>
        <p className="text-caption text-muted-foreground">Click a row to try a formula on it; click a computed column's header to change its formula.</p>
      </div>
      {c && <ChartCard key={c.key} col={c} sample={sample} anchor={card.el} onClose={() => setCard(null)} onSave={x => { setComp(a => a.map(y => y.key === x.key ? x : y)); setShown(x.key) }} />}
    </div>
  );
}
function ChartCard({ col, sample, anchor, onClose, onSave }) {
  const [label, setLabel] = useState(col.label), [text, setText] = useState(F.toShown(col.formula, [...CCOLS])), [format, setFormat] = useState(col.format);
  const names = CCOLS.map(x => ({ label: x.label, type: x.type }));
  const res = text.trim() ? F.run(text, { where: 'c', names }, sample) : null; const ok = res && !res.diags.length;
  const save = () => { if (ok) { onSave({ ...col, label, formula: F.toStored(text.replace(/^\s*=/, ''), CCOLS), format }); onClose() } };
  return (
    <Popover open onOpenChange={o => { if (!o) onClose() }}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent align="start" sideOffset={6} className="w-[26rem] p-4 cardpop" onEscapeKeyDown={e => { if (fxBusy()) e.preventDefault() }} onInteractOutside={e => { if (e.target?.closest?.('.monaco-editor,.fxlist,.fx-overflow,.context-view')) e.preventDefault() }} onOpenAutoFocus={e => e.preventDefault()}>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save() }}>
          <div className="flex flex-col gap-1.5"><Label htmlFor="cc-n">Name</Label><Input id="cc-n" value={label} onChange={e => setLabel(e.target.value)} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="cc-f">Formula</Label><FormulaEditor id="cc-f" value={text} onChange={setText} where="c" names={names} sample={sample} onSubmit={save} format={fmtOf(format)} autoFocus /></div>
          <div className="flex items-center gap-3"><Label>Shown as</Label><Select value={format} onValueChange={setFormat}><SelectTrigger className="w-36" aria-label="Shown as"><SelectValue /></SelectTrigger><SelectContent>{FORMATS.slice(0, 3).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select><span className="flex-1" /><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ok}>Done</Button></div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// ---------- the frame
const ASSETS = [['doc', 'Offer for Lindt AG', FileText, DocumentPage], ['board', 'Sizing workshop', Presentation, WhiteboardPage], ['chart', 'Revenue by region', ChartColumn, ChartPage]];
function App() {
  const [at, setAt] = useState(new URLSearchParams(location.search).get('a') || 'doc');
  const A = ASSETS.find(a => a[0] === at) || ASSETS[0]; const Page = A[3], Icon = A[2];
  useEffect(() => { const u = new URL(location.href); u.searchParams.set('a', at); history.replaceState(null, '', u) }, [at]);
  return (
    <TooltipProvider><div className="app">
      <nav className="side" aria-label="Assets"><div className="shead"><SquareFunction size={18} /><b>Atlas</b></div>
        <div className="tree">{ASSETS.map(([k, n, I]) => <button key={k} type="button" className="tl" data-on={at === k || undefined} style={{ '--d': 0, width: '100%' }} onClick={() => setAt(k)}><span className="tw"><I size={15} /></span><span className="truncate">{n}</span></button>)}
          <p className="fxnote">The table formula card is in the tables prototype: add a column, choose Calculation.</p></div></nav>
      <main className="main"><header className="fxhead"><Icon size={18} /><h2>{A[1]}</h2></header><Page key={at} /></main>
    </div><Toaster /></TooltipProvider>
  );
}
createRoot(document.getElementById('r')).render(<App />);
