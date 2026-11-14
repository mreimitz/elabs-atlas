/**
 * DG-138 step 7: the note under an override (`:::diagram`, `:::story`, `:::element`) whose source
 * changed since it was written (`override.sourceChanged`, from the server). It shows the source
 * text the override replaces, then and now, both as plain text (raw HTML stays text): then from
 * the basis the server names (a part revision or a publication, read like a figure's part; with
 * neither id the reader may not read it, and the note says so), now from the part the embed
 * shows. Both go through `overrideSourceText`, the same function the server hashes. `:::catalog`
 * and dot-qualified element overrides are never flagged (the server sends no check for them).
 */
import { useRef } from "react";
import { Badge, Text } from "@elabs-ai/components-ui";
import {
  overrideSourceText,
  type OverrideDirective,
} from "../../spec/override-source";
import type { EmbedEntry } from "../document-embeds";
import type { FigurePart } from "./figure-renderer";
import { usePartContent, type PartContentState } from "./part-content";

export const OVERRIDE_LABELS = {
  sourceChanged: "Source changed since your override",
  then: "Then",
  now: "Now",
  thenUnavailable: "The earlier text is not available to you.",
  nowUnavailable: "The current text could not be read.",
  removed: "No longer in the source.",
  empty: "No text.",
  loading: "Loading…",
} as const;

const L = OVERRIDE_LABELS;

/** The part revision or publication the override was written against, when the server names one. */
export function basisPart(entry: EmbedEntry): FigurePart | null {
  const override = entry.override;
  if (!override || !entry.part) return null;
  if (override.basisRevisionId)
    return {
      documentId: entry.part.documentId,
      revisionId: override.basisRevisionId,
      publicationId: null,
    };
  if (override.basisPublicationId)
    return {
      documentId: entry.part.documentId,
      revisionId: "",
      publicationId: override.basisPublicationId,
    };
  return null;
}

function overrideDirective(entry: EmbedEntry): OverrideDirective | null {
  return entry.directive === "diagram" ||
    entry.directive === "story" ||
    entry.directive === "element"
    ? entry.directive
    : null;
}

function fragmentOf(entry: EmbedEntry): string | undefined {
  return entry.directive === "story"
    ? entry.attributes?.step
    : entry.directive === "element"
      ? entry.attributes?.node
      : undefined;
}

/** The text to show, and whether it is wording about the text rather than the text itself. */
function sourceLine(
  state: PartContentState,
  directive: OverrideDirective,
  fragment: string | undefined,
  unavailable: string,
): { text: string; about: boolean } {
  if (state.status === "failed") return { text: unavailable, about: true };
  if (state.status !== "ready") return { text: L.loading, about: true };
  const diagram = state.content.diagram;
  if (!diagram) return { text: unavailable, about: true };
  const text = overrideSourceText(diagram, directive, fragment);
  if (text === null) return { text: L.removed, about: true };
  if (!text) return { text: L.empty, about: true };
  return { text, about: false };
}

function SourceText({
  slot,
  line,
}: {
  slot: string;
  line: { text: string; about: boolean };
}) {
  return (
    <Text
      as="span"
      data-slot={slot}
      tone={line.about ? "muted" : undefined}
      className="whitespace-pre-wrap break-words"
    >
      {line.text}
    </Text>
  );
}

export function OverrideNote({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const basis = basisPart(entry);
  const now = usePartContent(entry.part ?? null, target);
  const then = usePartContent(basis, target);
  const directive = overrideDirective(entry);
  if (!entry.override?.sourceChanged || !directive) return null;
  const fragment = fragmentOf(entry);
  return (
    <div
      ref={target}
      role="note"
      data-slot="document-override-note"
      className="flex min-w-0 flex-col gap-2 rounded-md border border-dashed border-border px-3 py-2"
    >
      <Badge variant="warning" className="self-start">
        {L.sourceChanged}
      </Badge>
      <dl className="m-0 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-caption font-medium">{L.then}</dt>
        <dd className="m-0 min-w-0">
          <SourceText
            slot="document-override-then"
            line={
              basis
                ? sourceLine(then, directive, fragment, L.thenUnavailable)
                : { text: L.thenUnavailable, about: true }
            }
          />
        </dd>
        <dt className="text-caption font-medium">{L.now}</dt>
        <dd className="m-0 min-w-0">
          <SourceText
            slot="document-override-now"
            line={sourceLine(now, directive, fragment, L.nowUnavailable)}
          />
        </dd>
      </dl>
    </div>
  );
}
