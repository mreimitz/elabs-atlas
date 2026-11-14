/**
 * DG-139 step 2: the reference completion provider handed to the library's
 * `attachCompletionsMonaco`. It asks `referenceCompletionContext` where the caret is, reads the
 * candidates through `items.ts` / `fragments.ts`, and turns them into the library's items: the
 * `label` is the title, the `detail` the kind, and the `insertText` is the only place an id
 * appears. Titles never reach `insertText`. A read-only editor gets nothing.
 *
 * The library replaces the text from `replaceFrom` to the caret. For `@` and `[[` that is the
 * query after the trigger (Monaco filters the list against that text, so the trigger cannot be
 * part of it); `acceptance.ts` removes the trigger once an item is accepted.
 */
import type {
  EditorCompletionContext,
  EditorCompletionItem,
  EditorCompletionProvider,
} from "@elabs-ai/components-editor/markdown";
import type { LastProvide } from "./acceptance";
import { referenceCompletionContext, type CompletionContext } from "./context";
import type { FragmentItem, FragmentSource } from "./fragments";
import {
  SEARCH_DEBOUNCE_MS,
  createQueryGate,
  directiveLineOf,
  loadCandidates,
  kindLabel,
  plainLabel,
  referenceOf,
  type Candidate,
  type QueryGate,
  type ReferenceReads,
  type Want,
} from "./items";

export interface ProviderDeps {
  reads: ReferenceReads;
  fragments: FragmentSource;
  /** True while the editor is read-only (checked at every request). */
  readOnly(): boolean;
  /** The document being edited, never offered as its own include. */
  selfId(): string | undefined;
  gate?: QueryGate;
}

/** What accepting an offered item should do after the text is in. */
export interface Offer {
  /** Move on to the directive's next empty `step`, `node` or `section` value. */
  chain: boolean;
  /** The reference this item writes and the title it was offered with (parts, not fragments). */
  reference?: string;
  title?: string;
}

export interface ReferenceProvider extends EditorCompletionProvider {
  /** The items of the last answer, by the text they insert. */
  readonly offers: ReadonlyMap<string, Offer>;
  /** Where the last non-empty answer replaces from, or null once used or cleared. */
  last(): LastProvide | null;
  clear(): void;
}

function wantOf(
  context: Extract<CompletionContext, { kind: "ref" }>,
  lineText: string,
): Want {
  // `::include{… part=documentation}` takes a diagram's documentation, not a document.
  if (
    context.directive === "include" &&
    /\spart=(?:"documentation"|documentation)(?:\s|\})/.test(lineText)
  )
    return "diagram";
  return context.directive;
}

export function candidateItem(
  candidate: Candidate,
  context: Extract<CompletionContext, { kind: "ref" | "line" }>,
): EditorCompletionItem {
  const reference = referenceOf(candidate);
  const insertText =
    context.kind === "line"
      ? directiveLineOf(candidate)
      : context.quoted
        ? reference
        : `"${reference}"`;
  return {
    label: plainLabel(candidate.title),
    detail: kindLabel(candidate),
    insertText,
    replaceFrom: context.replaceFrom,
  };
}

export function fragmentItem(
  item: FragmentItem,
  replaceFrom: number,
  detail: string,
): EditorCompletionItem {
  return {
    label: plainLabel(item.title ?? item.value),
    detail: item.title ? item.value : detail,
    insertText: item.value,
    replaceFrom,
  };
}

const FRAGMENT_DETAIL = {
  step: "Story step",
  node: "Element",
  section: "Section",
} as const;

export function createReferenceProvider(deps: ProviderDeps): ReferenceProvider {
  const gate = deps.gate ?? createQueryGate();
  let recorded: (LastProvide & { offers: Map<string, Offer> }) | null = null;
  const remember = (
    ctx: EditorCompletionContext,
    replaceFrom: number,
    items: EditorCompletionItem[],
    chain: boolean,
    parts?: ReadonlyMap<string, { reference: string; title: string }>,
  ) => {
    // A superseded or failed request answers nothing; it must not erase the live answer.
    if (!items.length) return;
    const offers = new Map<string, Offer>();
    for (const item of items)
      offers.set(item.insertText, { chain, ...parts?.get(item.insertText) });
    recorded = {
      line: ctx.line,
      replaceFrom,
      texts: new Set(offers.keys()),
      offers,
    };
  };
  return {
    id: "atlas.references",
    get offers() {
      return recorded?.offers ?? new Map<string, Offer>();
    },
    last: () => recorded,
    clear() {
      recorded = null;
    },
    async provide(ctx: EditorCompletionContext) {
      if (deps.readOnly()) return [];
      const context = referenceCompletionContext(ctx);
      if (!context) return [];
      if (context.kind === "fragment") {
        const found = await gate.run<FragmentItem[]>([], 0, (signal) =>
          deps.fragments.items(context.documentId, context.attr, signal),
        );
        const items = found.map((item) =>
          fragmentItem(
            item,
            context.replaceFrom,
            FRAGMENT_DETAIL[context.attr],
          ),
        );
        remember(ctx, context.replaceFrom, items, false);
        return items;
      }
      const want =
        context.kind === "line" ? "any" : wantOf(context, ctx.lineText);
      const wait = context.query.trim() ? SEARCH_DEBOUNCE_MS : 0;
      const candidates = await gate.run<Candidate[]>([], wait, (signal) =>
        loadCandidates(deps.reads, want, context.query, signal, deps.selfId()),
      );
      const parts = new Map<string, { reference: string; title: string }>();
      const items = candidates.map((candidate) => {
        const item = candidateItem(candidate, context);
        parts.set(item.insertText, {
          reference: referenceOf(candidate),
          title: candidate.title,
        });
        return item;
      });
      remember(ctx, context.replaceFrom, items, context.kind === "ref", parts);
      return items;
    },
  };
}
