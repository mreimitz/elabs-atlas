/**
 * DG-188 — "No migrated file renders its own footer layout outside the shell's slot."
 *
 * `MIGRATED_DIALOGS` lists the source files whose dialogs now render through `DialogShell`
 * (`src/shell/dialog-shell.tsx`). Wave C adds each file here in the same commit that migrates
 * it. A listed file must import the shell and must not lay out a footer of its own: no
 * brand-ui `DialogFooter` / `AlertDialogFooter`, no `ConfirmDialog` or alert-dialog buttons
 * (they bring their own footer), no hand-written footer slot, and no hand-rolled button row
 * (`justify-end` or `flex-col-reverse` wrapping buttons). The checker itself is tested on fixed
 * sources below, so an empty list still proves it bites.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Repository-relative paths of the files migrated to the dialog shell. */
const MIGRATED_DIALOGS = [
  // wp/dg-189-c3
  "src/catalog/entry-editor.tsx",
  "src/catalog/image-picker.tsx",
  "src/catalog/catalog-folder-tree.tsx",
  "src/explorer/media-actions.tsx",
  "src/components/component-workflow.tsx",
  "src/managed/authoring/image-promote-dialog.tsx",
  "src/managed/authoring/media-upload-dialog.tsx",
  "src/managed/document-section-link.tsx",
  "src/visual/visual-layout-controls.tsx",
  "src/shell/diagram-shell.tsx",
  "src/documentation/documentation-reader.tsx",
  // wp/dg-188-c2a
  "src/home/create-dialog.tsx",
  "src/managed/name-dialog.tsx",
  "src/managed/move-dialog.tsx",
  "src/managed/delete-folder.tsx",
  "src/managed/delete-document.tsx",
  "src/managed/document-properties-dialog.tsx",
  // wp/dg-189-explorer
  "src/explorer/explorer.tsx",
  // wp/dg-188-c2b
  "src/managed/proposals.tsx",
  "src/managed/proposal-reconcile.tsx",
  "src/managed/publish-folder-dialog.tsx",
  "src/managed/import-review.tsx",
  "src/managed/admin/invite-dialog.tsx",
  "src/managed/admin/handover-tab.tsx",
  "src/managed/admin/roles-tab.tsx",
  "src/managed/admin/users-tab.tsx",
  "src/managed/api-keys/api-keys-section.tsx",
  "src/shell/settings-dialog.tsx",
  "src/managed/source-update.tsx",
  // wp/DG-197-a
  "src/managed/access-dialog.tsx",
];

/** Blanks out `//` and `/* *\/` comments (including JSX `{/* *\/}`), keeping line numbers. */
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (_, before) => before);
}

const FOOTER_RULES = [
  {
    re: /<(?:DialogFooter|AlertDialogFooter)\b/,
    why: 'renders brand-ui\'s footer itself; pass `primary` / `secondary` (or `variant: "read-only"`) to DialogShell',
  },
  {
    re: /<(?:ConfirmDialog|AlertDialogAction|AlertDialogCancel)\b/,
    why: 'uses brand-ui\'s confirm or alert-dialog buttons, which bring their own footer; use DialogShell with `variant: "destructive"`',
  },
  {
    re: /data-slot=["'{`]+(?:alert-)?dialog-footer\b/,
    why: "writes a dialog-footer slot by hand",
  },
];

const BUTTON_ROW_WHY =
  "lays out a row of buttons by hand (justify-end / flex-col-reverse around buttons)";
/** The classes of a hand-rolled footer row. */
const ROW_CLASS = /(?:^|[\s"'`:])(?:justify-end|flex-col-reverse)(?=[\s"'`]|$)/;
/** A button inside a row: brand-ui's, Radix's close, or a plain one. */
const ROW_BUTTON = /<(?:Button|DialogClose|button)\b/;

/**
 * The end of the JSX opening tag that starts at `start` (the `<`): the index just past its `>`,
 * skipping `>` inside `{…}` expressions (an arrow's `=>`, a comparison) and inside strings.
 * `selfClosing` is true for `<Tag … />`.
 */
function openingTagEnd(code, start) {
  let depth = 0;
  let quote = null;
  for (let at = start + 1; at < code.length; at += 1) {
    const char = code[at];
    if (quote) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if (char === ">" && depth === 0) {
      return { end: at + 1, selfClosing: code[at - 1] === "/" };
    }
  }
  return { end: code.length, selfClosing: true };
}

/** The `className` value in an opening tag's text: a string or a `{…}` expression. */
function classNameOf(tag) {
  const at = tag.search(/\bclassName=/);
  if (at < 0) return "";
  let start = at + "className=".length;
  if (tag[start] === '"' || tag[start] === "'") {
    const end = tag.indexOf(tag[start], start + 1);
    return tag.slice(start, end < 0 ? tag.length : end + 1);
  }
  if (tag[start] !== "{") return "";
  let depth = 0;
  for (let end = start; end < tag.length; end += 1) {
    if (tag[end] === "{") depth += 1;
    else if (tag[end] === "}" && (depth -= 1) === 0)
      return tag.slice(start, end + 1);
  }
  return tag.slice(start);
}

/**
 * What an element named `name` holds, from `contentStart` (just past its opening tag) up to its
 * matching close tag: nested elements of the same name are counted, self-closing ones are not.
 */
function elementContent(code, name, contentStart) {
  const tags = new RegExp(`<(/?)${name}(?=[\\s>/])`, "g");
  tags.lastIndex = contentStart;
  let depth = 1;
  for (let match; (match = tags.exec(code));) {
    if (match[1]) {
      depth -= 1;
      if (depth === 0) return code.slice(contentStart, match.index);
    } else if (!openingTagEnd(code, match.index).selfClosing) {
      depth += 1;
    }
  }
  return code.slice(contentStart);
}

/**
 * Hand-rolled button rows: any element whose `className` has `justify-end` or
 * `flex-col-reverse` and whose content, up to its matching close tag, holds a button. Returns
 * the index of each row's opening `<`.
 */
function buttonRows(code) {
  const rows = [];
  const opening = /<([A-Za-z][\w.]*)(?=[\s>/])/g;
  for (let match; (match = opening.exec(code));) {
    const { end, selfClosing } = openingTagEnd(code, match.index);
    if (selfClosing) continue;
    if (!ROW_CLASS.test(classNameOf(code.slice(match.index, end)))) continue;
    const content = elementContent(code, match[1], end);
    if (ROW_BUTTON.test(content)) rows.push(match.index);
  }
  return rows;
}

/**
 * The shell's module in an import: `…/shell/dialog-shell` from elsewhere, `./dialog-shell` from
 * a file beside it in `src/shell/`.
 */
const SHELL_IMPORT = /(?:shell\/|\.\/)dialog-shell["']/;

/** Why `source` does not render its footer through the shell; empty when it does. */
function footerLayoutViolations(source) {
  const code = withoutComments(source);
  const found = [];
  const lineOf = (index) => code.slice(0, index).split("\n").length;
  if (!/\bDialogShell\b/.test(code) || !SHELL_IMPORT.test(code)) {
    found.push("does not import DialogShell from src/shell/dialog-shell");
  }
  for (const rule of FOOTER_RULES) {
    const match = rule.re.exec(code);
    if (!match) continue;
    found.push(`line ${lineOf(match.index)}: ${rule.why}`);
  }
  for (const index of buttonRows(code)) {
    found.push(`line ${lineOf(index)}: ${BUTTON_ROW_WHY}`);
  }
  return found;
}

// ── The checker, on fixed sources ────────────────────────────────────────────────────────

const shellImport = `import { DialogShell } from "../shell/dialog-shell";\n`;
const migrated = `${shellImport}
export function Rename({ open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell size="md" title="Rename" primary={{ label: "Rename" }} onSubmit={submit}>
        <div className="flex justify-end text-caption">{count}</div>
        <Input autoFocus />
      </DialogShell>
    </Dialog>
  );
}`;

test("checker: a dialog that renders through the shell passes", () => {
  assert.deepEqual(footerLayoutViolations(migrated), []);
});

test("checker: brand-ui's DialogFooter in a listed file fails, with its line", () => {
  // The footer every unmigrated form dialog has today (name-dialog.tsx, before DG-188).
  const source = `${shellImport}
<DialogContent className="sm:max-w-md">
  <form onSubmit={submit}>
    <DialogFooter>
      <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
      <Button type="submit">Rename</Button>
    </DialogFooter>
  </form>
</DialogContent>`;
  const found = footerLayoutViolations(source);
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^line 5: renders brand-ui's footer itself/);
});

test("checker: brand-ui's ConfirmDialog and alert-dialog buttons fail", () => {
  for (const tag of [
    "ConfirmDialog",
    "AlertDialogAction",
    "AlertDialogCancel",
  ]) {
    const found = footerLayoutViolations(
      `${shellImport}<${tag} title="Delete?" />`,
    );
    assert.equal(found.length, 1, tag);
    assert.match(found[0], /brand-ui's confirm or alert-dialog buttons/);
  }
  assert.match(
    footerLayoutViolations(`${shellImport}<AlertDialogFooter>`)[0],
    /renders brand-ui's footer itself/,
  );
});

test("checker: a hand-rolled button row fails, a justify-end elsewhere does not", () => {
  for (const row of [
    `<div className="flex justify-end gap-2">\n  <Button>Close</Button>`,
    `<div className={cn("flex flex-col-reverse gap-2 sm:flex-row", wide)}>\n<Button>OK</Button>`,
    `<div className="mt-4 flex justify-end">\n  <DialogClose asChild>`,
  ]) {
    const found = footerLayoutViolations(`${shellImport}${row}`);
    assert.equal(found.length, 1, row);
    assert.match(found[0], /lays out a row of buttons by hand/);
  }
  assert.deepEqual(
    footerLayoutViolations(
      `${shellImport}<div className="flex justify-end">{count}</div>`,
    ),
    [],
  );
});

test("checker: a button row is found past props with arrows, text before the buttons and lowercase buttons", () => {
  const rows = {
    // src/managed/access-dialog.tsx, the confirm row: a comment and a `ref` arrow sit between
    // the class and the first Button.
    "access-dialog shape": `
<section>
  <div
    className="flex flex-wrap justify-end gap-2"
    // The confirmation and its button come into view, as in the Share dialog.
    ref={(element) =>
      chosen ? element?.scrollIntoView?.({ block: "nearest" }) : undefined
    }
  >
    <Button variant="outline" onClick={close}>
      {OWNER_LABELS.cancel}
    </Button>
    {chosen ? <Button onClick={() => void save()}>Save</Button> : null}
  </div>
</section>`,
    "an onClick arrow on the row": `
<div className="flex justify-end gap-2" onClick={() => setOpen(count > 1)}>
  <Button>OK</Button>
</div>`,
    "text before the buttons": `
<div className="mt-4 flex justify-end gap-2">
  {error}
  <span>{hint}</span>
  <Button>Retry</Button>
</div>`,
    "a lowercase button": `
<div className={cn("flex flex-col-reverse gap-2", wide)}>
  <button type="button" onClick={close}>Close</button>
</div>`,
  };
  for (const [name, row] of Object.entries(rows)) {
    const found = footerLayoutViolations(`${shellImport}${row}`);
    assert.equal(found.length, 1, `${name}: ${found.join("; ")}`);
    assert.match(
      found[0],
      /^line \d+: lays out a row of buttons by hand/,
      name,
    );
  }
  // The access-dialog row is reported at its opening tag (line 4 here, after the import).
  assert.match(
    footerLayoutViolations(`${shellImport}${rows["access-dialog shape"]}`)[0],
    /^line 4: /,
  );
});

test("checker: justify-end without buttons is not a footer, even beside one", () => {
  const source = `${shellImport}
<DialogShell size="md" title="Rename" primary={{ label: "Rename" }}>
  <div className="flex justify-end text-caption">{count} / 80</div>
  <div className="flex items-center justify-end gap-1">
    <Badge>{kind}</Badge>
    <span className="sm:justify-end">{owner}</span>
  </div>
  <img className="justify-end" alt="" />
  <Button variant="ghost">Naming rules</Button>
</DialogShell>`;
  assert.deepEqual(footerLayoutViolations(source), []);
});

test("checker: a hand-written footer slot fails", () => {
  const found = footerLayoutViolations(
    `${shellImport}<div data-slot="dialog-footer">`,
  );
  assert.match(found[0], /writes a dialog-footer slot by hand/);
});

test("checker: a listed file that does not use the shell fails", () => {
  const found = footerLayoutViolations(migrated.replace(shellImport, ""));
  assert.deepEqual(found, [
    "does not import DialogShell from src/shell/dialog-shell",
  ]);
});

test("checker: the shell imported from beside it in src/shell counts", () => {
  const sibling = migrated.replace(
    shellImport,
    `import { DialogShell } from "./dialog-shell";\n`,
  );
  assert.deepEqual(footerLayoutViolations(sibling), []);
  for (const other of ["./other-dialog-shell", "./dialog-shell-old"]) {
    assert.deepEqual(
      footerLayoutViolations(
        migrated.replace(
          shellImport,
          `import { DialogShell } from "${other}";\n`,
        ),
      ),
      ["does not import DialogShell from src/shell/dialog-shell"],
      other,
    );
  }
});

test("checker: a footer only mentioned in a comment does not count", () => {
  const source = `${migrated}
// Was <DialogFooter> before DG-188.
/* <ConfirmDialog /> and <div className="flex justify-end"><Button> */
{/* <DialogFooter> */}`;
  assert.deepEqual(footerLayoutViolations(source), []);
});

// ── The migrated list ────────────────────────────────────────────────────────────────────

test("the migrated list names real files, once each", () => {
  assert.equal(new Set(MIGRATED_DIALOGS).size, MIGRATED_DIALOGS.length);
  for (const file of MIGRATED_DIALOGS) {
    assert.ok(existsSync(`${root}${file}`), `${file} exists`);
  }
});

test("no migrated file renders its own footer layout outside the shell's slot", () => {
  const offenders = MIGRATED_DIALOGS.flatMap((file) =>
    footerLayoutViolations(readFileSync(`${root}${file}`, "utf8")).map(
      (why) => `${file}: ${why}`,
    ),
  );
  assert.deepEqual(offenders, []);
});

// ── No dialog of a migrated file bypasses the shell (DG-189) ────────────────────────────

/**
 * A dialog drawn without the shell: brand-ui's `DialogContent` or `AlertDialogContent` used
 * directly, or its `ConfirmDialog`. The shell itself wraps `DialogContent`; a migrated file
 * renders `DialogShell` in its place, so a listed file holds none of them.
 */
const BYPASS = /<(DialogContent|AlertDialogContent|ConfirmDialog)(?=[\s>/])/g;

/** Each dialog in `source` drawn without the shell, as `line N: <Tag>`. */
function dialogsOutsideShell(source) {
  const code = withoutComments(source);
  return [...code.matchAll(BYPASS)].map(
    (match) =>
      `line ${code.slice(0, match.index).split("\n").length}: <${match[1]}> draws a dialog without DialogShell`,
  );
}

test("checker: a dialog drawn without the shell is found, with its line", () => {
  const source = `${shellImport}<DialogShell size="md" title="A" primary={{ label: "OK" }} />
<DialogContent className="sm:max-w-lg">
<AlertDialogContent>
<ConfirmDialog title="Delete?" />
<DialogContentWrapper />
// <DialogContent> in a comment
<DialogShell size="sm" title="B" primary={{ label: "OK" }} />`;
  assert.deepEqual(dialogsOutsideShell(source), [
    "line 3: <DialogContent> draws a dialog without DialogShell",
    "line 4: <AlertDialogContent> draws a dialog without DialogShell",
    "line 5: <ConfirmDialog> draws a dialog without DialogShell",
  ]);
  assert.deepEqual(dialogsOutsideShell(migrated), []);
});

test("no migrated file draws a dialog without the shell", () => {
  const offenders = MIGRATED_DIALOGS.flatMap((file) =>
    dialogsOutsideShell(readFileSync(`${root}${file}`, "utf8")).map(
      (why) => `${file}: ${why}`,
    ),
  );
  assert.deepEqual(offenders, []);
});

// ── Every migrated dialog declares a size from the scale (DG-189) ───────────────────────

/** The scale's names; `dialog-sizes.ts` holds them as a type, so they are listed here. */
const SIZES = ["sm", "md", "lg", "xl"];
const shellTags = () => new RegExp("<DialogShell(?=[\\s>/])", "g");

/** The line of each `DialogShell` opening tag that declares no size from the scale. */
function shellsWithoutSize(source) {
  const code = withoutComments(source);
  const missing = [];
  for (const match of code.matchAll(shellTags())) {
    const { end } = openingTagEnd(code, match.index);
    const tag = code.slice(match.index, end);
    const size = /\bsize="(\w+)"/.exec(tag)?.[1];
    // A dialog with two layouts may choose between two sizes, each a literal from the scale
    // (the document dialog: `md` to propose, `xl` to publish to Public).
    const choice = /\bsize=\{[^{}?]+\?\s*"(\w+)"\s*:\s*"(\w+)"\s*\}/.exec(tag);
    const chosen =
      choice !== null && SIZES.includes(choice[1]) && SIZES.includes(choice[2]);
    // The frame variant (the Explorer) is brand-ui's `full` size; no other dialog may be.
    const frameFull = size === "full" && /\bvariant="frame"/.test(tag);
    // The sheet variant (the Create window) is one fixed frame and takes no size.
    const sheet = size === undefined && /\bvariant="sheet"/.test(tag);
    if (!SIZES.includes(size) && !frameFull && !chosen && !sheet) {
      missing.push(code.slice(0, match.index).split("\n").length);
    }
  }
  return missing;
}

test("checker: a shell without a size from the scale is found, with its line", () => {
  const source = `${shellImport}<DialogShell size="md" title="A" />
<DialogShell title="B" />
<DialogShell size="huge" title="C" />
<DialogShell variant="read-only" size="lg" title="D" />`;
  assert.deepEqual(shellsWithoutSize(source), [3, 4]);
});

test("checker: a choice between two sizes counts only when both are on the scale", () => {
  const source = `${shellImport}<DialogShell size={wide ? "xl" : "md"} title="A" />
<DialogShell size={wide ? "huge" : "md"} title="B" />
<DialogShell size={wide ? big : "md"} title="C" />
<DialogShell size={sizeOf(kind)} title="D" />`;
  assert.deepEqual(shellsWithoutSize(source), [3, 4, 5]);
});

test("checker: full is a size only for the frame variant", () => {
  const source = `${shellImport}<DialogShell variant="frame" size="full" />
<DialogShell size="full" title="B" />`;
  assert.deepEqual(shellsWithoutSize(source), [3]);
});

test("checker: the sheet variant is its own frame and takes no size", () => {
  const source = `${shellImport}<DialogShell variant="sheet" title="A" />
<DialogShell variant="sheet" size="full" title="B" />
<DialogShell variant="read-only" title="C" />`;
  assert.deepEqual(shellsWithoutSize(source), [3, 4]);
});

test("every dialog in a migrated file declares a size from the scale", () => {
  const offenders = MIGRATED_DIALOGS.flatMap((file) => {
    const source = readFileSync(`${root}${file}`, "utf8");
    const lines = shellsWithoutSize(source).map(
      (line) => `${file}:${line}: DialogShell declares no size from the scale`,
    );
    if (!shellTags().test(withoutComments(source)))
      lines.push(`${file}: renders no DialogShell`);
    return lines;
  });
  assert.deepEqual(offenders, []);
});

test("the hosted Publish component source draws no dialog of its own", () => {
  // It only supplies hosted data to the shared PublicationControl in component-workflow.tsx.
  const code = withoutComments(
    readFileSync(`${root}src/managed/component-publication.tsx`, "utf8"),
  );
  assert.doesNotMatch(code, /<Dialog|DialogContent|ConfirmDialog/);
});
