/**
 * DG-147: the hosted card's action for a node whose own `docs` links to a section of a hosted
 * document (`ws/<id>#section:<heading>`, or `ws/<id>#part:<path>/section:<heading>` in a research
 * document; `docsSectionLink`). The action is one generic label, the same whatever it links to,
 * and nothing is read until it is used (D9). It opens a dialog in place, which reads the
 * document as the person viewing it (D7: `readDocumentOrPublished`, the head for someone who may
 * author it, else its current publication; drafts never leak), cuts the section by DG-142's rule
 * (`includedPart` with `section`; in the combined form the section must lie inside the named
 * part, and parts exist only in research documents) and draws it with the safe Markdown renderer
 * and the document page's own body extensions (`bodyExtensionsOf`), so a heading's id is not
 * drawn and a section of internal text keeps its "Internal" mark (D22). The dialog resolves no
 * references and loads no attached image: an embed inside the section stays the body's
 * placeholder, as on the page before its references answer.
 *
 * Before a successful read the dialog names nothing: any failed read (an unknown document, one
 * the reader may not read, an outage) shows one fixed line, byte for byte the same. After it, a
 * section the document does not hold (or a part that does not hold it) shows another fixed line
 * that echoes nothing of the document. A section that is there shows the document's title, the
 * section (its own heading first) and "Open document", which lands on that section in the hosted
 * document route. Esc and Close hand focus back to the action. The published viewer swaps this
 * module for `src/viewer/adapters/document-section-link.ts`, which draws nothing.
 */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { FileText } from "lucide-react";
import { Button, Dialog, StatePanel } from "@elabs-ai/components-ui";
import {
  DocumentationMarkdown,
  type MarkdownExtension,
} from "../documentation/documentation-markdown";
import {
  includedPart,
  sectionRange,
} from "../../server/managed/document-includes.mjs";
import {
  documentBodyStart,
  isResearchDocument,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { bundlePart } from "../../server/managed/research-bundle.mjs";
import type { DocsSectionLink } from "../spec/dialect/docs-link";
import { toHash } from "../routes/use-hash";
import { managedPath } from "../state/managed-path";
import { DialogShell } from "../shell/dialog-shell";
import { isAbort, type ManagedClient } from "./client";
import { ConvertedChartsProvider } from "./converted-charts";
import type { ConvertedChart } from "./guards";
import type { ResolvedEmbed } from "./document-embeds";
import { readDocumentOrPublished } from "./published-read";
import { managedClient } from "./store";

/** The action's and the dialog's strings, in one place (`conventions/i18n-strings`). */
export const DOCUMENT_SECTION_LABELS = {
  action: "Open linked section",
  title: "Linked section",
  description: "Linked from this diagram.",
  loading: "Loading section…",
  /** Any failed read: identical for an unknown and an unreadable document (D9). */
  unavailable: "The linked section could not be opened.",
  /** A read document without the section, or a part that does not hold it. */
  missing: "The linked section is not in its document.",
  openDocument: "Open document",
  close: "Close",
} as const;

const L = DOCUMENT_SECTION_LABELS;

export type DocumentSectionState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "missing" }
  | {
      status: "ready";
      title: string;
      href: string;
      markdown: string;
      extensions: readonly MarkdownExtension[];
      /** DG-557: the converted charts of the text the section was cut from. */
      convertedCharts?: ConvertedChart[];
    };

export type DocumentSectionClient = Pick<
  ManagedClient,
  "getDocument" | "getPublishedDocument" | "getRevision"
>;

/**
 * The section `link` names in `text`, cut by DG-142's rule with its heading at level 1 (drawn
 * one level below the dialog's title), or null when the text does not hold it there.
 */
export function cutDocumentSection(
  text: string,
  link: DocsSectionLink,
): string | null {
  return cutDocumentSectionPart(text, link)?.markdown ?? null;
}

/**
 * DG-421 (RS-36 B9): `cutDocumentSection` with the text's resolved embeds carried along,
 * re-indexed to the cut section's own directives (`includedPart`'s `embeds`), so the section's
 * embeds resolve as they do in the whole document.
 */
export function cutDocumentSectionPart(
  text: string,
  link: DocsSectionLink,
  embeds: readonly ResolvedEmbed[] = [],
): { markdown: string; embeds: ResolvedEmbed[] } | null {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  if (link.part !== undefined) {
    if (!isResearchDocument(text)) return null;
    const part = bundlePart(text, link.part, parsed);
    const range = sectionRange(text, link.section, parsed);
    if (
      !part ||
      !range ||
      range.start < part.bodyStart ||
      range.start >= part.end
    )
      return null;
  }
  const part = includedPart(text, {
    section: link.section,
    parsed,
    embeds,
  });
  return part ? { markdown: part.markdown, embeds: [...part.embeds] } : null;
}

/** Where "Open document" lands: the document at the section (DG-146's address). */
export function documentSectionHref(link: DocsSectionLink): string {
  return toHash({
    kind: "doc",
    path: managedPath(link.documentId),
    ...(link.part !== undefined ? { part: link.part } : {}),
    section: link.section,
  });
}

/**
 * Reads the linked document as this person may (D7) and cuts the section. A failed read is the
 * `failed` state; an abort rejects.
 */
export async function loadDocumentSection(
  client: DocumentSectionClient,
  link: DocsSectionLink,
  signal?: AbortSignal,
): Promise<Exclude<DocumentSectionState, { status: "loading" }>> {
  let kind: string, title: string, text: string;
  let convertedCharts: ConvertedChart[] | undefined;
  try {
    const read = await readDocumentOrPublished(client, link.documentId, signal);
    if (read.source === "head") {
      ({ kind, title } = read.document);
      ({ yaml: text, convertedCharts } = await client.getRevision(
        link.documentId,
        read.document.headRevisionId,
        signal,
      ));
    } else {
      ({ kind, title } = read.published.document);
      ({ yaml: text, convertedCharts } = read.published.snapshot.root);
    }
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw error;
    return { status: "failed" };
  }
  const markdown = kind === "doc" ? cutDocumentSection(text, link) : null;
  if (markdown === null) return { status: "missing" };
  // Loaded only here: the body extensions' embed figures import the element card, which
  // imports this file.
  const { bodyExtensionsOf } = await import("./use-document-references");
  return {
    status: "ready",
    title,
    href: documentSectionHref(link),
    markdown,
    extensions: bodyExtensionsOf(markdown, null, { images: null }),
    ...(convertedCharts ? { convertedCharts } : {}),
  };
}

/** The dialog's body for a state. */
export function DocumentSectionBody({
  state,
}: {
  state: DocumentSectionState;
}) {
  switch (state.status) {
    case "loading":
      return <StatePanel kind="loading" title={L.loading} />;
    case "failed":
      // Only the fixed line: an empty description keeps StatePanel's default ("Please try
      // again") away, so every failed read shows the same words (D9).
      return <StatePanel kind="error" title={L.unavailable} description="" />;
    case "missing":
      return <StatePanel kind="empty" title={L.missing} />;
    case "ready":
      return (
        <ConvertedChartsProvider charts={state.convertedCharts}>
          <DocumentationMarkdown
            text={state.markdown}
            extensions={state.extensions}
          />
        </ConvertedChartsProvider>
      );
  }
}

const plainClick = (event: MouseEvent) =>
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

export function DocumentSectionLink({
  link,
  client = managedClient,
}: {
  link: DocsSectionLink;
  /** The client seam (tests); the hosted client by default, read only when the dialog opens. */
  client?: () => DocumentSectionClient;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DocumentSectionState>({
    status: "loading",
  });
  const trigger = useRef<HTMLButtonElement>(null);
  const leaving = useRef(false);
  const { documentId, part, section } = link;
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setState({ status: "loading" });
    loadDocumentSection(
      client(),
      { documentId, ...(part !== undefined ? { part } : {}), section },
      request.signal,
    ).then(
      (next) => {
        if (!request.signal.aborted) setState(next);
      },
      () => {
        // Aborted (the dialog closed or the link changed), or the body could not be drawn.
        if (!request.signal.aborted) setState({ status: "failed" });
      },
    );
    return () => request.abort();
  }, [open, client, documentId, part, section]);
  const ready = state.status === "ready" ? state : null;
  return (
    <>
      <Button
        ref={trigger}
        variant="link"
        size="sm"
        className="px-0"
        aria-haspopup="dialog"
        data-slot="document-section-action"
        onClick={() => setOpen(true)}
      >
        <FileText aria-hidden="true" />
        {L.action}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogShell
          variant="read-only"
          size="lg"
          data-slot="document-section-dialog"
          title={ready ? ready.title : L.title}
          description={L.description}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!leaving.current) trigger.current?.focus();
            leaving.current = false;
          }}
        >
          <div
            className="flex flex-col gap-4"
            aria-busy={state.status === "loading"}
          >
            <DocumentSectionBody state={state} />
            {ready ? (
              <Button asChild variant="outline" className="self-start">
                <a
                  href={ready.href}
                  onClick={(event) => {
                    if (!plainClick(event)) return;
                    leaving.current = true;
                    setOpen(false);
                  }}
                >
                  {L.openDocument}
                </a>
              </Button>
            ) : null}
          </div>
        </DialogShell>
      </Dialog>
    </>
  );
}
