/**
 * DG-139 step 2: tidying after an item is accepted. The library replaces only the query after
 * the typed `@` or `[[` (Monaco filters the list against that text), so the trigger itself, and
 * the `]]` the editor closed `[[` with, are removed here once the inserted text is in. Pure.
 */

export interface Removal {
  /** 1-based first column removed. */
  startColumn: number;
  /** 1-based column after the last one removed. */
  endColumn: number;
}

/**
 * The columns to remove from `lineText` (the line after the insertion) for text inserted at
 * `startColumn` with `insertedLength` characters: the trigger right before it and a `]]` right
 * after it when the trigger was `[[`. Nothing when no trigger precedes the insertion.
 */
export function triggerRemovals(
  lineText: string,
  startColumn: number,
  insertedLength: number,
): Removal[] {
  const before = lineText.slice(0, startColumn - 1);
  const length = before.endsWith("[[") ? 2 : before.endsWith("@") ? 1 : 0;
  if (length === 0) return [];
  const removals: Removal[] = [
    { startColumn: startColumn - length, endColumn: startColumn },
  ];
  const end = startColumn + insertedLength;
  if (length === 2 && lineText.slice(end - 1, end + 1) === "]]")
    removals.push({ startColumn: end, endColumn: end + 2 });
  return removals;
}

/** What the editor reports about one content change (a subset of Monaco's event). */
export interface ChangeInfo {
  text: string;
  startLine: number;
  endLine: number;
  startColumn: number;
  /** Undo, redo, or a whole-model reset: never an acceptance, never a trigger. */
  replay: boolean;
}

/** The context of the provider's most recent answer. */
export interface LastProvide {
  line: number;
  replaceFrom: number;
  /** The texts that answer inserted. */
  texts: ReadonlySet<string>;
}

/**
 * Is this change the editor accepting one of the items just offered? Strict: not an undo or
 * redo, on the line and at the column the answer replaces from, and exactly one of its texts.
 * Typing a letter that happens to equal an offered id, anywhere else, is not an acceptance.
 */
export function isAcceptance(
  last: LastProvide | null,
  change: ChangeInfo,
): boolean {
  return (
    last !== null &&
    !change.replay &&
    change.startLine === change.endLine &&
    change.startLine === last.line &&
    change.startColumn === last.replaceFrom &&
    last.texts.has(change.text)
  );
}

/**
 * Should this change (re)open the picker so a typed query is searched, not just filtered
 * locally? Yes when it is a typed or deleted single-line edit that is not an acceptance,
 * the caret now sits in a reference or line completion, and either the picker was opened here
 * (`armed`) or the text after the caret's trigger is being typed.
 */
export function shouldRetrigger(input: {
  change: ChangeInfo;
  accepted: boolean;
  armed: boolean;
  context: {
    kind: "ref" | "fragment" | "line";
    trigger?: string | null;
  } | null;
}): boolean {
  const { change, accepted, armed, context } = input;
  if (change.replay || accepted || !context) return false;
  if (context.kind === "fragment") return false;
  if (change.text.includes("\n") || change.startLine !== change.endLine)
    return false;
  return armed || Boolean(context.trigger);
}

/** Authoring aids exist only while the document can be edited. */
export function aidsEnabled(readOnly: boolean): boolean {
  return !readOnly;
}
