---
type: "Research Output"
title: "Writing formulas: IntelliSense in the elabs code editor"
description: "Concept for writing Atlas formulas (DG-596) in every asset: one formula editor on the elabs CodeEditor (Monaco) with completion of names and functions, parameter help, hover, problems with quick fixes, a live result and a function list; context per asset, words, accessibility, the phone, library gaps, and what the prototype proves."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T18:46:52Z"
status: "review"
---

# Writing formulas: IntelliSense in the elabs code editor

The owner asked on 2026-12-18 for a concept for IntelliSense when people write formulas, on the code editor component of the elabs components. The prototype implements it in a table's column card, a document, a whiteboard and a chart ([formulas prototype](prototype/formulas-prototype.html), [tables prototype](prototype/tables-prototype.html); 12 interaction checks in `prototype/checks/fxshots.mjs` pass).

## 1. One formula editor everywhere

Atlas gets one React component, `FormulaEditor`, built on `CodeEditor` from `@elabs-ai/components-editor` (Monaco, with the brand theme bridge Atlas already uses for YAML). Every place that takes a formula uses it, with the same look, keys and words:

| Place | Item | What `{…}` offers |
| --- | --- | --- |
| A table's column card, "Calculation" | DG-583 | The table's other columns, with their kind; columns shown from another table say so |
| A chart's computed column (Data tab) | DG-596 M3 | The chart's data columns |
| A document or story slide, "Calculation" card | DG-596 M5 | The document's named values and named calculations |
| A whiteboard, calculation sticky or text | DG-596 M6 | The board's named objects |
| A calculation reading a table, in a document, slide or board | DG-593 | That table's columns, as lists |

## 2. What the field looks like

- One line that grows to at most four as the formula wraps; a muted `=` in front, so people see it is a formula; a function button (ƒ) at the end.
- Under it, one line that always answers: the live result for a sample ("Agree on one customer number: Soon", "Feb · South: CHF 66,000", "Result: CHF 77,832"), or what is wrong in words, with the fix as a button ("Change to {Status}").
- **Enter** saves when no list is open; **Tab** or **Enter** takes a suggestion; **Escape** first closes a list, then the card; **Ctrl+Space** shows everything that can be used here.
- People type labels (`{Day rate}`); Atlas stores keys, so renaming a column or value changes no formula. A leading `=` is accepted and dropped; `×` and `÷` become `*` and `/`.

## 3. IntelliSense, feature by feature

| Feature | Shown when | What it shows | Built from |
| --- | --- | --- | --- |
| Names | `{` is typed, or Ctrl+Space | Every name of this place with its kind (number, text, date, yes or no, list) and its value in the sample; filtered as one types; the closing `}` is added | The place's name provider |
| Functions | Letters are typed outside `{}` and quotes | The functions allowed here (`where` of `FORMULA_FUNCTIONS`), with group, signature, meaning and an example; choosing one adds `(` and opens the parameter help | `FORMULA_FUNCTIONS` |
| Ranking | Inside a function's argument | Names of the kind the argument wants first: numbers in `SUM`, dates in `DAYS`, text in `LEFT`, conditions in `IF`'s first argument | `wants(call)` |
| Parameter help | `(` or `,` inside a call | The signature with the current argument bold and the meaning | `innerCall`, `FORMULA_FUNCTIONS` |
| Hover | Pointer on a function or name | A function: signature, meaning, example; a name: kind, where it comes from, value in the sample; a function Atlas leaves out: why | The same list and provider |
| Problems | 0.5 s after typing stops (a good result shows at once) | Red underline at the exact place and the message in words in the result line | The checker of `src/spec/formula/` |
| Quick fixes | A problem with a fix | "Change to {Status}", "Change to SUM" as a button in the result line and on **Ctrl+.** (a command of the editor); the hover over the red line names the problem | `fix` of a diagnostic |
| Live result | Always | The value for the sample; an error as its code and words ("#DIV/0! Divided by 0 in Train the first 20 report authors") | The evaluator |
| Try on another row | Tables and charts | Clicking a row makes it the sample | The host |
| Function list | The ƒ button | Every allowed function by group, searchable; choosing one inserts it at the cursor | `FORMULA_FUNCTIONS` |
| Colours | Always | Names, functions, text, numbers and operators in the theme's code colours | Monarch tokens on `--code-*` tokens |
| Pairs | Typing `{`, `(`, `"` | The closing character is added and typed over | Language configuration |

Messages, all in plain words: "Nothing here is called {Statu}. Did you mean {Status}?", "There is no function SUMM. Did you mean SUM?", "VLOOKUP is not available. Atlas connects tables instead: connect the column to the other table, then show more from it.", "RUNNING works in charts only: the rows of a table have no fixed order.", "IF(condition, value_if_true, [value_if_false]): a value is missing.", "IF( needs its closing )", "This calculation uses itself".

## 4. How it is built

- The language `atlas-formula` is registered once; completion, parameter help, hover and quick fixes are providers keyed by the editor's model, which look up that editor's context (place, names, sample, current problems). Two editors on one page never mix their names.
- Every decision is a pure function of `src/spec/formula/`, shared with the server: `tokenize`, `check`, `at(text, caret)` (what to offer), `innerCall` (which argument), `wants` (which kind). The MCP tools answer the same problems with the same words.
- Monaco's floating widgets live in one host element at the end of `<body>` (`overflowWidgetsDomNode` with `fixedOverflowWidgets`). Inside a card that is placed with a CSS transform, fixed widgets are otherwise drawn off screen: the prototype hit this.
- Only Monaco's editor worker is loaded. The editor code loads when a formula field first opens; a formula shown read-only (a column's About, a document's source) is coloured with the tokenizer, without Monaco.
- Cards that hold the editor keep it open while a list is open (`fxBusy()` on Escape) and treat clicks in the widget host as inside.
- The app's own CSS must not reach Monaco's widgets: in the prototype, the app's `.main` class (flex column) pushed the completion list's text out of its rows, so the list looked empty until `.monaco-editor .main` and `.fx-overflow .main` were reset. Atlas checks the same for its class names.
- Monaco's own quick-fix menu (`editor.action.quickFix`) opened with its header only in the prototype; the result-line button and Ctrl+. are the specified path, and making the native menu render is a check in DG-596 M2b, not a requirement.

## 5. Accessibility

- `ariaLabel` and `ariaInvalid` reach Monaco's text area (the `CodeEditor` props for this); the result line is `aria-live="polite"`, so the result and problems are read out.
- Problems are words and a button, not only a red line; the function list works with the keyboard.
- Monaco's own completion list is announced by screen readers; the function list is the path for people who do not type formulas.

## 6. Phones

Monaco does not work well with touch keyboards. Below 640 px or on a coarse pointer, the field becomes a plain text area with the same result line, the same problem words and fixes, and a list of names and functions above the keyboard (from `at` and `FORMULA_FUNCTIONS`, so the behaviour is the same). Not in the prototype.

## 7. Gaps in the elabs components (generic, for the library)

Following the library's rule that a missing look is fixed generically:

1. A one-line mode of `CodeEditor` (`singleLine`: grows with its content to a maximum, Enter calls `onSubmit` when no widget is open, no line numbers or gutter).
2. A prop that places Monaco's floating widgets in a host outside the component (for cards, dialogs and popovers that move with transforms).
3. Later, documents can show a multi-line calculation block with the `MarkdownEditor`'s existing `calc` hooks (`tokenize`, `evaluate`, `complete`, `CalcBlock`), evaluated by the same engine. Not part of DG-596.

## 8. What the prototype proves

`prototype/checks/fxshots.mjs`, 12 steps against the built prototypes: names after `{` with kinds and accepting with Tab; functions while typing; parameter help with the current argument; a misspelt name with its message, quick fix and the fixed text; hover on a function; VLOOKUP and RUNNING refused in a table; the function list; an error result in words; a document whose numbers follow a changed value; a whiteboard whose sums follow a changed sticky; a whiteboard calculation that needs itself; a chart's running total tried on a chosen row. Pictures: `mockups/fx-01` to `fx-16`.

# Citations

- [DG-596](/Roadmap/completed/DG-596-formula-language/item.md), [engine research](2026-12-18-formula-engines.md)
- `@elabs-ai/components-editor` 6.0.0: `CodeEditor` props (`language`, `options`, `onMount`, `ariaLabel`, `ariaInvalid`) and the `calc` hooks of `MarkdownEditor`, read from the package's type definitions in this repository's `node_modules`
- Atlas's Monaco use today: `src/editor/language-service.ts`, `src/compat/monaco-environment.ts`
