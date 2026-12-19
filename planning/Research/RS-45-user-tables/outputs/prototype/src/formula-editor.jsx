// The formula field of every Atlas asset: the elabs CodeEditor (Monaco) as a one-line editor with the
// formula language's IntelliSense. One component for tables, charts, documents, stories and whiteboards.
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker&inline';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor } from '@elabs-ai/components-editor';
import { Popover, PopoverTrigger, PopoverContent, Input } from '@elabs-ai/components-ui';
import { SquareFunction, CircleAlert, CornerDownLeft } from 'lucide-react';
import * as F from './formula.mjs';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

const LANG = 'atlas-formula';
/** Monaco's widgets (completion list, parameter help, hovers) live here, outside any card: a card is moved with a transform, which would misplace fixed widgets inside it. */
let host = null;
const overflowHost = () => { if (!host) { host = document.createElement('div'); host.className = 'monaco-editor fx-overflow'; document.body.append(host) } return host };
const contexts = new Map(); // model uri → {where, names, sample, diags}
let registered = false;
const KIND_WORD = { number: 'number', text: 'text', date: 'date', check: 'yes or no', list: 'list', any: 'any' };

function register(monaco) {
  if (registered) return; registered = true;
  monaco.languages.register({ id: LANG });
  monaco.languages.setLanguageConfiguration(LANG, {
    brackets: [['(', ')'], ['{', '}']],
    autoClosingPairs: [{ open: '(', close: ')' }, { open: '{', close: '}' }, { open: '"', close: '"' }],
    surroundingPairs: [{ open: '(', close: ')' }, { open: '"', close: '"' }],
    wordPattern: /[A-Za-z_][A-Za-z0-9_.]*/,
  });
  monaco.languages.setMonarchTokensProvider(LANG, {
    ignoreCase: true,
    tokenizer: {
      root: [
        [/\{[^}]*\}?/, 'variable'],
        [/"([^"]|"")*"?/, 'string'],
        [/\d+(\.\d+)?%?/, 'number'],
        [/(TRUE|FALSE)\b/, 'keyword'],
        [/[A-Za-z_][\w.]*(?=\s*\()/, 'function'],
        [/[-+*/^&=<>%×÷]|<>|<=|>=/, 'operator'],
        [/[(),]/, 'delimiter'],
      ],
    },
  });
  const ctxOf = model => contexts.get(model.uri.toString());

  monaco.languages.registerCompletionItemProvider(LANG, {
    triggerCharacters: ['{', '(', ',', ' '],
    provideCompletionItems(model, pos) {
      const c = ctxOf(model); if (!c) return { suggestions: [] };
      const text = model.getValue(), off = model.getOffsetAt(pos), at = F.at(text, off);
      if (at.mode === 'text') return { suggestions: [] };
      const rangeFrom = model.getPositionAt(at.from);
      const closing = at.mode === 'name' && text[off] === '}' ? 1 : 0;
      const range = { startLineNumber: rangeFrom.lineNumber, startColumn: rangeFrom.column, endLineNumber: pos.lineNumber, endColumn: pos.column + closing };
      const want = at.mode === 'any' ? F.wants(at.call) : null;
      const names = c.names.map((n, k) => ({
        label: { label: `{${n.label}}`, description: KIND_WORD[n.type] || '' },
        kind: monaco.languages.CompletionItemKind.Variable,
        insertText: `{${n.label}}`, filterText: `{${n.label}} ${n.label}`, range,
        detail: n.from ? `${n.from}` : (c.sample ? `${c.sample.label}: ${F.show(c.sample.get(n.label)) || 'empty'}` : KIND_WORD[n.type]),
        documentation: { value: n.note || (c.sample ? `**{${n.label}}** · ${KIND_WORD[n.type] || 'value'}\n\nIn ${c.sample.label}: ${F.show(c.sample.get(n.label)) || 'empty'}` : `**{${n.label}}** · ${KIND_WORD[n.type] || 'value'}`) },
        sortText: (want && n.type === want ? '0' : '1') + String(k).padStart(3, '0'),
      }));
      if (at.mode === 'name') return { suggestions: names };
      const fns = F.FUNCTIONS.filter(f => f.where.includes(c.where)).map(f => ({
        label: { label: f.name, description: f.group },
        kind: monaco.languages.CompletionItemKind.Function,
        insertText: f.max === 0 ? `${f.name}()` : `${f.name}($0)`, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
        range, detail: f.sig,
        documentation: { value: `${f.desc}${f.example ? `\n\n\`${f.example}\`` : ''}` },
        command: { id: 'editor.action.triggerParameterHints', title: '' },
        sortText: '2' + f.name,
      }));
      const bools = ['TRUE', 'FALSE'].map(b => ({ label: b, kind: monaco.languages.CompletionItemKind.Keyword, insertText: b, range, sortText: '3' + b }));
      return { suggestions: at.prefix ? [...fns, ...names, ...bools] : [...names, ...fns] };
    },
  });

  monaco.languages.registerCodeActionProvider(LANG, {
    provideCodeActions(model, range) {
      const c = ctxOf(model); if (!c) return { actions: [], dispose() { } };
      const actions = c.diags.filter(d => d.fix).map(d => { const a = model.getPositionAt(d.s), b = model.getPositionAt(d.e); return { title: d.fix.label, kind: 'quickfix', isPreferred: true, edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }, text: d.fix.text } }] } } });
      return { actions, dispose() { } };
    },
  }, { providedCodeActionKinds: ['quickfix'] });

  monaco.languages.registerSignatureHelpProvider(LANG, {
    signatureHelpTriggerCharacters: ['(', ','], signatureHelpRetriggerCharacters: [','],
    provideSignatureHelp(model, pos) {
      const call = F.innerCall(model.getValue(), model.getOffsetAt(pos)); const f = call && F.BY_NAME[call.f];
      if (!f) return null;
      const ps = F.params(f.sig);
      return { value: { signatures: [{ label: f.sig, documentation: { value: f.desc }, parameters: ps.map(p => ({ label: p })) }], activeSignature: 0, activeParameter: Math.min(call.arg, Math.max(0, ps.length - 1)) }, dispose() { } };
    },
  });

  monaco.languages.registerHoverProvider(LANG, {
    provideHover(model, pos) {
      const c = ctxOf(model); if (!c) return null;
      const off = model.getOffsetAt(pos);
      const tok = F.tokenize(model.getValue()).find(t => t.s <= off && off <= t.e && (t.k === 'fn' || t.k === 'ref'));
      if (!tok) return null;
      const r = { startLineNumber: 1, startColumn: tok.s + 1, endLineNumber: 1, endColumn: tok.e + 1 };
      if (tok.k === 'fn') {
        const u = tok.v.toUpperCase(), f = F.BY_NAME[u];
        if (F.NEVER[u]) return { range: r, contents: [{ value: `**${u}** is not available` }, { value: F.NEVER[u] }] };
        if (!f) return null;
        return { range: r, contents: [{ value: `**${f.sig}**` }, { value: f.desc + (f.example ? `\n\nExample: \`${f.example}\`` : '') }] };
      }
      const n = c.names.find(x => x.label.toLowerCase() === tok.v.trim().toLowerCase());
      if (!n) return null;
      return { range: r, contents: [{ value: `**{${n.label}}** · ${KIND_WORD[n.type] || 'value'}${n.from ? ` · ${n.from}` : ''}` }, ...(c.sample ? [{ value: `In ${c.sample.label}: **${F.show(c.sample.get(n.label)) || 'empty'}**` }] : [])] };
    },
  });

}

/**
 * props: value, onChange, where ('t'|'c'|'d'|'b'), names [{label, type, from?, note?}],
 * sample {label, get(name), all(name, group)} — the row or values the live result is worked out for,
 * onSubmit, format, autoFocus, ariaLabel, placeholder
 */
export function FormulaEditor({ value, onChange, where, names, sample, onSubmit, format, autoFocus, ariaLabel = 'Formula', placeholder = 'Type = or a name in braces, such as {Days} * {Rate}', id }) {
  const edRef = useRef(null), monRef = useRef(null), uri = useRef(null);
  const [height, setH] = useState(38);
  const [focus, setFocus] = useState(false);
  const ctx = useMemo(() => ({ where, names }), [where, JSON.stringify(names)]);
  const now = useMemo(() => value.trim() ? F.run(value.replace(/^\s*=/, ''), ctx, sample || { get: () => null, all: () => [] }) : null, [value, ctx, sample]);
  // problems show after a short pause, so half-typed formulas are not shouted at; a good result shows at once
  const [res, setRes] = useState(now);
  useEffect(() => { if (!now || !now.diags.length) { setRes(now); return } const t = setTimeout(() => setRes(now), 500); return () => clearTimeout(t) }, [now]);
  const subRef = useRef(onSubmit); subRef.current = onSubmit;

  useEffect(() => {
    const ed = edRef.current, mon = monRef.current; if (!ed || !mon) return;
    const model = ed.getModel(); if (!model) return;
    const key = model.uri.toString(); uri.current = key;
    const diags = res?.diags || [];
    contexts.set(key, { ...ctx, sample, diags: diags.map(d => ({ ...d, s: d.s + (value.match(/^\s*=/)?.[0].length || 0) })) });
    const shift = value.match(/^\s*=/)?.[0].length || 0;
    mon.editor.setModelMarkers(model, LANG, diags.map(d => { const a = model.getPositionAt(d.s + shift), b = model.getPositionAt(Math.min(value.length, d.e + shift)); return { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: Math.max(b.column, a.column + 1), message: d.msg, code: d.code, severity: mon.MarkerSeverity.Error } }));
  }, [res, ctx, sample, value]);
  useEffect(() => () => { if (uri.current) contexts.delete(uri.current) }, []);

  const err = res?.diags?.[0];
  const applyFix = d => { const ed = edRef.current; if (!ed || !d?.fix) return; const m = ed.getModel(), shift = value.match(/^\s*=/)?.[0].length || 0, a = m.getPositionAt(d.s + shift), b = m.getPositionAt(d.e + shift); ed.executeEdits('fx', [{ range: { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }, text: d.fix.text }]); ed.focus() };
  const fixRef = useRef(null); fixRef.current = () => applyFix((res?.diags || []).find(d => d.fix));
  const v = res?.value;
  return (
    <div className="fx" data-focus={focus || undefined}>
      <div className="fxbox" style={{ height }}>
        <span className="fxeq" aria-hidden>=</span>
        <CodeEditor
          id={id}
          value={value}
          onChange={x => onChange(x.replace(/\n/g, ' '))}
          language={LANG}
          height={height}
          ariaLabel={ariaLabel}
          ariaInvalid={!!err}
          contextMenu="none"
          options={{
            lineNumbers: 'off', glyphMargin: false, folding: false, lineDecorationsWidth: 4, lineNumbersMinChars: 0,
            minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', overviewRulerLanes: 0, hideCursorInOverviewRuler: true,
            renderLineHighlight: 'none', occurrencesHighlight: 'off', selectionHighlight: false, matchBrackets: 'near', guides: { indentation: false }, scrollbar: { vertical: 'hidden', horizontal: 'hidden', alwaysConsumeMouseWheel: false },
            fixedOverflowWidgets: true, lightbulb: { enabled: 'off' }, overflowWidgetsDomNode: overflowHost(), quickSuggestions: { other: true, comments: false, strings: false }, wordBasedSuggestions: 'off',
            suggestOnTriggerCharacters: true, acceptSuggestionOnEnter: 'on', tabCompletion: 'on', parameterHints: { enabled: true },
            suggest: { showWords: false, showSnippets: false, preview: true, insertMode: 'replace', showStatusBar: false }, padding: { top: 9, bottom: 9 },
            fontSize: 13.5, automaticLayout: true, placeholder,
          }}
          onMount={(ed, mon) => {
            edRef.current = ed; monRef.current = mon; register(mon);
            const model = ed.getModel(); if (model) mon.editor.setModelLanguage(model, LANG);
            ed.addCommand(mon.KeyCode.Enter, () => subRef.current?.(), '!suggestWidgetVisible');
            ed.addCommand(mon.KeyMod.CtrlCmd | mon.KeyCode.Period, () => fixRef.current?.());
            ed.onDidContentSizeChange(e => setH(Math.min(120, Math.max(38, e.contentHeight))));
            ed.onDidFocusEditorText(() => setFocus(true)); ed.onDidBlurEditorText(() => setFocus(false));
            if (autoFocus) setTimeout(() => ed.focus(), 50);
            window.__fx = ed;
          }}
        />
        <FunctionBrowser where={where} onPick={f => { const ed = edRef.current; if (!ed) return; const sel = ed.getSelection(); ed.executeEdits('fx', [{ range: sel, text: f.max === 0 ? `${f.name}()` : `${f.name}(` }]); ed.focus(); setTimeout(() => ed.trigger('fx', 'editor.action.triggerParameterHints', {}), 30) }} />
      </div>
      <div className="fxres" aria-live="polite">
        {!value.trim() ? <span className="m">Start with a name in braces or a function. <kbd>Ctrl</kbd> <kbd>Space</kbd> shows everything you can use.</span>
          : err ? <span className="bad"><CircleAlert size={13} />{err.msg}{err.fix && <button type="button" className="fxfix" title="Ctrl+." onClick={() => applyFix(err)}>{err.fix.label}</button>}</span>
            : F.isErr(v) ? <span className="bad"><CircleAlert size={13} /><b>{v.error}</b> {F.ERR_WORDS[v.error]}{sample ? ` in ${sample.label}` : ''}</span>
              : <span>{sample ? <>{sample.label}: </> : 'Result: '}<b className="fxv">{F.show(v, format) || 'empty'}</b></span>}
        {focus && <span className="fxk"><CornerDownLeft size={11} /> to save</span>}
      </div>
    </div>
  );
}

function FunctionBrowser({ where, onPick }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState('');
  const list = F.FUNCTIONS.filter(f => f.where.includes(where) && (!q || (f.name + ' ' + f.desc).toLowerCase().includes(q.toLowerCase())));
  const groups = [...new Set(list.map(f => f.group))];
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) setQ('') }}>
      <PopoverTrigger asChild><button type="button" className="fxbtn" aria-label="Functions" title="Functions"><SquareFunction size={15} /></button></PopoverTrigger>
      <PopoverContent align="end" className="fxlist" onOpenAutoFocus={e => { e.preventDefault(); setTimeout(() => document.querySelector('.fxlist input')?.focus(), 0) }}>
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search functions" aria-label="Search functions" />
        <div className="fxscroll">
          {groups.map(g => <div key={g}><div className="fxg">{g}</div>{list.filter(f => f.group === g).map(f => <button type="button" key={f.name} className="fxi" onClick={() => { onPick(f); setOpen(false) }}><b>{f.name}</b><span>{f.desc}</span></button>)}</div>)}
          {!list.length && <p className="m" style={{ padding: 8 }}>No function matches.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** True while the formula editor shows its completion list or parameter help: Escape then closes those, not the card around it. */
export const fxBusy = () => !!document.querySelector('.fx-overflow .suggest-widget.visible, .fx-overflow .parameter-hints-widget.visible, .fx-overflow .action-widget');
