/** Native contents shared by the automatic page and an authored ::contents block. */
import { createContext, useContext, useId } from "react";
import { decodeDirectiveValue } from "../../../server/managed/document-references.mjs";
export interface PrintHeading {
  /** The heading element's id in the print view. */
  id: string;
  /** 1 to 6. */
  level: number;
  text: string;
}

export type AuthoredContents = Readonly<
  Record<string, readonly PrintHeading[]>
>;
export const AuthoredContentsContext = createContext<AuthoredContents>({});
/** The contents page; nothing when the body has no heading. */
export function PrintContents({
  entries,
  title = "Contents",
  native = false,
}: {
  entries: readonly PrintHeading[];
  title?: string;
  native?: boolean;
}) {
  const titleId = useId();
  if (entries.length === 0) return null;
  const top = Math.min(...entries.map((entry) => entry.level));
  return (
    <nav
      data-slot="document-print-contents"
      aria-labelledby={titleId}
      className="flex flex-col gap-6 text-foreground"
    >
      <h2 id={titleId} className="m-0 text-2xl font-semibold">
        {title}
      </h2>
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {entries.map((entry) => (
          <li
            key={entry.id}
            data-level={entry.level}
            style={{
              paddingInlineStart: native
                ? `calc(${entry.level - top} * var(--basic-contents-indent, 1.25rem))`
                : `${(entry.level - top) * 1.25}rem`,
            }}
          >
            <a
              href={`#${entry.id}`}
              data-slot="document-print-contents-entry"
              className="flex items-baseline gap-3 text-foreground no-underline"
            >
              <span
                data-slot="document-print-contents-label"
                className="min-w-0 flex-1 break-words"
              >
                {entry.text}
              </span>
              <span
                data-slot="document-print-contents-leader"
                aria-hidden="true"
                style={{ display: "var(--basic-contents-leaders, none)" }}
              />
              <span
                data-print-page-of={entry.id}
                className="w-[4ch] shrink-0 text-right tabular-nums text-muted-foreground"
              />
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** In the reading/source view this is a labelled placeholder; Pages resolves its rows. */
export function AuthoredContentsBlock({
  attributes,
}: {
  attributes: Record<string, string>;
}) {
  const key = useId();
  const all = useContext(AuthoredContentsContext);
  const entries = all[key];
  const title = decodeDirectiveValue(attributes.title ?? "Contents");
  return (
    <div
      data-slot="atlas-contents"
      data-contents-key={key}
      data-contents-depth={attributes.depth ?? "2"}
    >
      {entries?.length ? (
        <PrintContents entries={entries} title={title} native />
      ) : (
        <span>{title}</span>
      )}
    </div>
  );
}

/** Collect after each marker, excluding side notes, bands, cards and figures. */
export function authoredContentsOf(
  body: ParentNode,
  headings: readonly PrintHeading[],
): AuthoredContents {
  const result: Record<string, readonly PrintHeading[]> = {};
  const elements = new Map(
    Array.from(body.querySelectorAll<HTMLElement>("[data-print-heading]")).map(
      (element) => [element.dataset.printHeading, element],
    ),
  );
  for (const marker of body.querySelectorAll<HTMLElement>(
    '[data-slot="atlas-contents"]',
  )) {
    const following = headings.filter((heading) => {
      const element = elements.get(heading.id);
      return (
        element &&
        Boolean(marker.compareDocumentPosition(element) & 4) &&
        !element.closest(
          '[data-slot="atlas-aside"], [data-slot="atlas-band"], [data-card], figure',
        )
      );
    });
    const top = Math.min(...following.map((entry) => entry.level));
    const depth = Number(marker.dataset.contentsDepth ?? 2);
    result[marker.dataset.contentsKey ?? ""] = following.filter(
      (entry) => entry.level < top + depth,
    );
  }
  return result;
}
