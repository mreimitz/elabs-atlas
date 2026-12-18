/**
 * DG-596 M2b: the Monaco form of the formula field, on `CodeEditor` of `@elabs-ai/components-editor`.
 * Loaded lazily by `formula-editor.tsx`. Every decision (what to offer, which argument, what a hover
 * says) comes from `formula-position.ts`; this file only draws them as Monaco providers, sets the
 * one-line options and wires the keys. The elabs components have no one-line mode and no widget
 * host yet, so Atlas sets those Monaco options itself (see the DG-596 hand-off proposal).
 */
import { useEffect, useRef, useState } from "react";
import {
  CodeEditor,
  type CodeEditorProps,
  type MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import { FormulaFunctionList } from "./formula-function-list";
import { escapeOutcome } from "./formula-model";
import type { FormulaEditorProps } from "./formula-props";
import { FormulaResultLine } from "./formula-result-line";
import {
  functionInsertion,
  hoverAt,
  signatureAt,
  suggestionsAt,
} from "./formula-position";
import type {
  FormulaContext,
  FormulaDiagnostic,
  FormulaLanguageService,
} from "./formula-service";
import { useFormulaState } from "./formula-state";
import { formulaListOpen, getFormulaWidgetHost } from "./formula-widget-host";

type MonacoNamespace = Parameters<NonNullable<CodeEditorProps["onMount"]>>[1];

export const FORMULA_LANGUAGE = "atlas-formula";

/** What the providers of one editor read: they are keyed by the editor's model. */
interface Binding {
  service: FormulaLanguageService;
  context: FormulaContext;
  diagnostics: () => FormulaDiagnostic[];
}
const bindings = new Map<string, Binding>();
let registered = false;

/** Monaco options that make the editor one line that wraps to at most four. */
export const FORMULA_EDITOR_OPTIONS = {
  lineNumbers: "off",
  glyphMargin: false,
  folding: false,
  lineDecorationsWidth: 4,
  lineNumbersMinChars: 0,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  wordWrap: "on",
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  renderLineHighlight: "none",
  occurrencesHighlight: "off",
  selectionHighlight: false,
  matchBrackets: "near",
  guides: { indentation: false },
  scrollbar: {
    vertical: "hidden",
    horizontal: "hidden",
    alwaysConsumeMouseWheel: false,
  },
  lightbulb: { enabled: "off" as never },
  quickSuggestions: { other: true, comments: false, strings: false },
  wordBasedSuggestions: "off",
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: "on",
  tabCompletion: "on",
  parameterHints: { enabled: true },
  suggest: {
    showWords: false,
    showSnippets: false,
    preview: true,
    insertMode: "replace",
    showStatusBar: false,
  },
  padding: { top: 9, bottom: 9 },
  automaticLayout: true,
  contextmenu: false,
} as const;

function register(monaco: MonacoNamespace) {
  if (registered) return;
  registered = true;
  const L = FORMULA_LANGUAGE;
  monaco.languages.register({ id: L });
  monaco.languages.setLanguageConfiguration(L, {
    brackets: [
      ["(", ")"],
      ["{", "}"],
    ],
    autoClosingPairs: [
      { open: "(", close: ")" },
      { open: "{", close: "}" },
      { open: '"', close: '"', notIn: ["string"] },
    ],
    surroundingPairs: [
      { open: "(", close: ")" },
      { open: '"', close: '"' },
    ],
    wordPattern: /[A-Za-z_][A-Za-z0-9_.]*/,
  });
  monaco.languages.setMonarchTokensProvider(L, {
    ignoreCase: true,
    tokenizer: {
      root: [
        [/\{[^}]*\}?/, "variable"],
        [/"([^"]|"")*"?/, "string"],
        [/\d+(\.\d+)?%?/, "number"],
        [/(TRUE|FALSE)\b/, "keyword"],
        [/[A-Za-z_][\w.]*(?=\s*\()/, "function"],
        [/[-+*/^&=<>%]/, "operator"],
        [/[(),;]/, "delimiter"],
      ],
    },
  });
  const bindingOf = (model: { uri: { toString(): string } }) =>
    bindings.get(model.uri.toString());
  const range = (
    model: ReturnType<MonacoCodeEditor["getModel"]> & object,
    from: number,
    to: number,
  ) => {
    const a = model.getPositionAt(from);
    const b = model.getPositionAt(to);
    return {
      startLineNumber: a.lineNumber,
      startColumn: a.column,
      endLineNumber: b.lineNumber,
      endColumn: b.column,
    };
  };

  monaco.languages.registerCompletionItemProvider(L, {
    triggerCharacters: ["{", "(", ",", " "],
    provideCompletionItems(model, pos) {
      const b = bindingOf(model);
      if (!b) return { suggestions: [] };
      const caret = model.getOffsetAt(pos);
      const items = suggestionsAt(
        b.service,
        b.context,
        model.getValue(),
        caret,
      );
      const K = monaco.languages.CompletionItemKind;
      return {
        suggestions: items.map((s) => ({
          label: { label: s.label, description: s.tag },
          kind:
            s.kind === "function"
              ? K.Function
              : s.kind === "name"
                ? K.Variable
                : K.Keyword,
          insertText: s.snippet,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          filterText: s.filterText,
          sortText: s.sortText,
          detail: s.detail,
          documentation: { value: s.documentation },
          range: range(model as never, s.from, caret + s.trailing),
          command:
            s.kind === "function"
              ? { id: "editor.action.triggerParameterHints", title: "" }
              : undefined,
        })),
      };
    },
  });

  monaco.languages.registerSignatureHelpProvider(L, {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [","],
    provideSignatureHelp(model, pos) {
      const b = bindingOf(model);
      if (!b) return null;
      const sig = signatureAt(
        b.service,
        model.getValue(),
        model.getOffsetAt(pos),
      );
      if (!sig) return null;
      return {
        value: {
          signatures: [
            {
              label: sig.label,
              documentation: { value: sig.meaning },
              parameters: sig.parameters.map((p) => ({ label: p })),
            },
          ],
          activeSignature: 0,
          activeParameter: sig.active,
        },
        dispose() {},
      };
    },
  });

  monaco.languages.registerHoverProvider(L, {
    provideHover(model, pos) {
      const b = bindingOf(model);
      if (!b) return null;
      const h = hoverAt(
        b.service,
        b.context,
        model.getValue(),
        model.getOffsetAt(pos),
      );
      if (!h) return null;
      return {
        range: range(model as never, h.from, h.to),
        contents: h.contents.map((value) => ({ value })),
      };
    },
  });

  monaco.languages.registerCodeActionProvider(
    L,
    {
      provideCodeActions(model) {
        const b = bindingOf(model);
        const actions = (b?.diagnostics() ?? [])
          .filter((d) => d.fix)
          .map((d) => ({
            title: d.fix!.title,
            kind: "quickfix",
            isPreferred: true,
            edit: {
              edits: [
                {
                  resource: model.uri,
                  versionId: model.getVersionId(),
                  textEdit: {
                    range: range(model as never, d.fix!.from, d.fix!.to),
                    text: d.fix!.insert,
                  },
                },
              ],
            },
          }));
        return { actions, dispose() {} };
      },
    },
    { providedCodeActionKinds: ["quickfix"] },
  );
}

export function FormulaEditorImpl(props: FormulaEditorProps) {
  const {
    context,
    service,
    ariaLabel = "Formula",
    placeholder = "Type a name in braces, such as {Days} * {Rate}",
  } = props;
  const state = useFormulaState(props);
  const stateRef = useRef(state);
  stateRef.current = state;
  const propsRef = useRef(props);
  propsRef.current = props;
  const [editor, setEditor] = useState<MonacoCodeEditor | null>(null);
  const monacoRef = useRef<MonacoNamespace | null>(null);
  const [height, setHeight] = useState(38);
  const [focused, setFocused] = useState(false);
  // Looked up once: the host is created and placed at the end of <body> a single time.
  const [widgetHost] = useState(() => getFormulaWidgetHost());

  // The providers read this editor's names and current problems through its model.
  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;
    const key = model.uri.toString();
    bindings.set(key, {
      service,
      context,
      diagnostics: () => stateRef.current.view.diagnostics,
    });
    return () => void bindings.delete(key);
  }, [editor, service, context]);

  // Red underlines follow the held-back view, and only while the text still matches it.
  useEffect(() => {
    const model = editor?.getModel();
    const monaco = monacoRef.current;
    if (!model || !monaco) return;
    const current = model.getValue() === state.shown.text;
    monaco.editor.setModelMarkers(
      model,
      FORMULA_LANGUAGE,
      current
        ? state.shown.diagnostics.map((d) => {
            const a = model.getPositionAt(d.from);
            const b = model.getPositionAt(Math.max(d.to, d.from + 1));
            return {
              startLineNumber: a.lineNumber,
              startColumn: a.column,
              endLineNumber: b.lineNumber,
              endColumn: Math.max(b.column, a.column + 1),
              message: d.message,
              code: d.code,
              severity:
                d.severity === "error"
                  ? monaco.MarkerSeverity.Error
                  : monaco.MarkerSeverity.Warning,
            };
          })
        : [],
    );
  }, [editor, state.shown]);

  // Escape closes a list before the card. A window capture listener runs before a dialog's own
  // Escape handling, so the list is closed here and the key is not passed on.
  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !editor.hasTextFocus()) return;
      const out = escapeOutcome(formulaListOpen(), !!propsRef.current.onCancel);
      if (out.closeList) {
        editor.trigger("formula", "hideSuggestWidget", {});
        editor.trigger("formula", "closeParameterHints", {});
      }
      if (out.cancel) propsRef.current.onCancel?.();
      if (out.consume) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);

  const applyFixNow = () => {
    const ed = editor;
    const model = ed?.getModel();
    const fix = stateRef.current.firstFix();
    if (!ed || !model || !fix) return;
    const a = model.getPositionAt(fix.from);
    const b = model.getPositionAt(fix.to);
    ed.executeEdits("formula-fix", [
      {
        range: {
          startLineNumber: a.lineNumber,
          startColumn: a.column,
          endLineNumber: b.lineNumber,
          endColumn: b.column,
        },
        text: fix.insert,
      },
    ]);
    ed.focus();
  };
  const fixRef = useRef(applyFixNow);
  fixRef.current = applyFixNow;

  return (
    <div data-slot="formula-editor" className="flex flex-col gap-1.5">
      <div
        data-focus={focused || undefined}
        className="flex items-start gap-1 rounded-md border border-input bg-background pl-2 data-[focus]:border-ring"
      >
        <span aria-hidden className="pt-2 text-muted-foreground">
          =
        </span>
        <div className="min-w-0 flex-1" style={{ height }}>
          <CodeEditor
            id={props.id}
            value={state.text}
            onChange={state.setText}
            language={FORMULA_LANGUAGE}
            height={height}
            ariaLabel={ariaLabel}
            ariaInvalid={state.shown.diagnostics.length > 0}
            contextMenu="none"
            options={{
              ...FORMULA_EDITOR_OPTIONS,
              fixedOverflowWidgets: true,
              overflowWidgetsDomNode: widgetHost,
              placeholder,
            }}
            onMount={(ed, monaco) => {
              monacoRef.current = monaco;
              register(monaco);
              const model = ed.getModel();
              if (model)
                monaco.editor.setModelLanguage(model, FORMULA_LANGUAGE);
              // Enter saves unless it is taking a suggestion.
              ed.addCommand(
                monaco.KeyCode.Enter,
                () => void stateRef.current.save(ed.getValue()),
                "!suggestWidgetVisible",
              );
              const fix = () => fixRef.current();
              ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period, fix);
              ed.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.Period, fix);
              ed.onDidContentSizeChange((e) => {
                const line = ed.getOption(
                  monaco.editor.EditorOption.lineHeight,
                );
                setHeight(
                  Math.min(line * 4 + 18, Math.max(38, e.contentHeight)),
                );
              });
              ed.onDidFocusEditorText(() => {
                // A dialog opened since may have appended after the host: move it back to last.
                getFormulaWidgetHost();
                setFocused(true);
              });
              ed.onDidBlurEditorText(() => setFocused(false));
              if (propsRef.current.autoFocus) setTimeout(() => ed.focus(), 50);
              setEditor(ed);
            }}
          />
        </div>
        <FormulaFunctionList
          service={service}
          context={context}
          onPick={(f) => {
            const ed = editor;
            if (!ed) return;
            const { text, caretBack } = functionInsertion(f);
            const sel = ed.getSelection();
            if (!sel) return;
            ed.executeEdits("formula-function", [{ range: sel, text }]);
            const pos = ed.getPosition();
            if (pos && caretBack)
              ed.setPosition({
                lineNumber: pos.lineNumber,
                column: pos.column - caretBack,
              });
            ed.focus();
            setTimeout(
              () =>
                ed.trigger(
                  "formula",
                  "editor.action.triggerParameterHints",
                  {},
                ),
              30,
            );
          }}
        />
      </div>
      <FormulaResultLine
        view={state.shown}
        sampleLabel={props.sampleLabel}
        onFix={applyFixNow}
      />
    </div>
  );
}

export default FormulaEditorImpl;
