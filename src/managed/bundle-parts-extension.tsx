/**
 * DG-146 step 6: what a research bundle changes in the safe Markdown renderer. Rendering only:
 * the source and the saved text are never changed.
 *
 * - A part's marker (`::part{…}`) and its front matter are data, never document text: wherever a
 *   document's Markdown is drawn, the renderer is given the text with them blanked
 *   (`maskPartHeads`), offsets and lines unchanged.
 * - The bundle page shows one entry (`shownRangeExtension`): the topic, or one part's body.
 * - The bundle page finds a chapter by its line (`headingLinesExtension`): each heading of the
 *   page's own text is drawn as the renderer draws it, with its 1-based line as a data attribute.
 * - A link whose target is a document link (`ws/<id>`, `ws/<id>#part:…`, `ws/<id>#section:…`,
 *   `parseDocumentLink`) opens that document's page, at that place when it names one
 *   (`documentLinksExtension`), keeping the page's other params (presenting, a step, the lens)
 *   when it is the same document. DG-201 (owner decision 2026-10-27): a plain `ws/<id>` link,
 *   as a Markdown folder import leaves it, opens the document too.
 *
 * The Atlas parser's ranges decide (`server/managed/document-references.mjs`). Run the range filter
 * before every other extension (it hides nodes the others must not see) and the heading lines
 * after all of them.
 */
import type { MouseEvent, ReactNode } from "react";
import { ProseHeading } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../interaction/surface-link";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import type { ParsedDocumentBody } from "../../server/managed/document-references.mjs";
import { parseDocumentLink } from "../../server/managed/research-bundle.mjs";
import {
  navigate,
  parseRoute,
  toHash,
  withBundlePlace,
  type Route,
} from "../routes/use-hash";
import { managedPath } from "../state/managed-path";
import { mayHoldParts, parseBundleText } from "./bundle-parts";

type Positioned = MarkdownNode & {
  position?: {
    start?: { line?: number; offset?: number };
    end?: { offset?: number };
  };
};

/**
 * The text the renderer draws: `text` with every part's marker line and front matter turned into
 * spaces, each line break kept. Offsets and line numbers stay those of `text`, and the blank lines
 * end a paragraph or an HTML block before a part, so no part head is ever drawn and no part's
 * first lines run into the entry above it (nor a body's first paragraph into a front matter
 * closed by `...`). The same string when the text has no part boundary.
 */
export function maskPartHeads(
  text: string,
  parsed?: Pick<ParsedDocumentBody, "parts">,
): string {
  if (!parsed && !mayHoldParts(text)) return text;
  const parts = (parsed ?? parseBundleText(text)).parts;
  if (!parts.length) return text;
  let drawn = "";
  let at = 0;
  for (const part of parts) {
    if (part.start < at || part.bodyStart < part.start) continue;
    drawn +=
      text.slice(at, part.start) +
      text.slice(part.start, part.bodyStart).replace(/[^\r\n]/g, " ");
    at = part.bodyStart;
  }
  return drawn + text.slice(at);
}

/**
 * Shows only the top-level nodes lying wholly inside `[start, end)` of the drawn `text`
 * (`maskPartHeads`): a node that runs out of the range belongs to no single entry and is not
 * shown. A node without a position stays.
 */
export function shownRangeExtension(
  text: string,
  { start, end }: { start: number; end: number },
): MarkdownExtension {
  // The Markdown parser skips a leading byte order mark without counting it.
  const base = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  return {
    transform: (tree) => {
      const children = tree.children;
      if (!children) return tree;
      const kept = children.filter((node) => {
        const position = (node as Positioned).position;
        const from = position?.start?.offset;
        if (from === undefined) return true;
        const to = position?.end?.offset ?? from;
        return from + base >= start && to + base <= end;
      });
      return kept.length === children.length
        ? tree
        : { ...tree, children: kept };
    },
  };
}

interface LineHeading extends MarkdownNode {
  line?: number;
}

/** Draws each heading as the renderer does, with `data-heading-line` (the page's own text only). */
export const headingLinesExtension: MarkdownExtension = {
  transform: (tree) => {
    const visit = (node: MarkdownNode): MarkdownNode => {
      if (node.type === "heading") {
        const line = (node as Positioned).position?.start?.line;
        return { ...node, type: "atlasHeading", line } as LineHeading;
      }
      return node.children
        ? { ...node, children: node.children.map(visit) }
        : node;
    };
    return visit(tree);
  },
  nodes: {
    atlasHeading: (node, children, key) => (
      <ProseHeading
        key={key}
        level={Math.min(6, (node.depth ?? 1) + 2) as 3 | 4 | 5 | 6}
        data-heading-line={(node as LineHeading).line}
      >
        {children}
      </ProseHeading>
    ),
  },
};

interface DocumentLinkNode extends MarkdownNode {
  route?: Route;
}

/** The page route a document link names (at its place when it has one), or null for any other link. */
export function documentLinkRoute(url: string | undefined): Route | null {
  const link = parseDocumentLink(url);
  if (!link) return null;
  return {
    kind: "doc",
    path: managedPath(link.documentId),
    ...(link.part !== undefined ? { part: link.part } : {}),
    ...(link.section !== undefined ? { section: link.section } : {}),
  };
}

/**
 * Where following a document link from the page at `hash` goes: the same document keeps its other
 * params (presenting, a step, the lens) with the link's place; another document opens fresh.
 */
export function documentLinkTarget(link: Route, hash: string): Route {
  if (link.kind !== "doc" || link.path === null) return link;
  return withBundlePlace(parseRoute(hash), link.path, {
    ...(link.part !== undefined ? { part: link.part } : {}),
    ...(link.section !== undefined ? { section: link.section } : {}),
  });
}

function follow(route: Route) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window keeps the browser's own handling of the address.
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigate(documentLinkTarget(route, window.location.hash));
  };
}

/** Opens a document link with a part or section on that document's page at that place. */
export const documentLinksExtension: MarkdownExtension = {
  transform: (tree) => {
    let changed = false;
    const visit = (node: MarkdownNode): MarkdownNode => {
      if (node.type === "link") {
        const route = documentLinkRoute(node.url);
        if (route) {
          changed = true;
          return {
            ...node,
            type: "atlasDocumentLink",
            route,
          } as DocumentLinkNode;
        }
      }
      if (!node.children) return node;
      const children = node.children.map(visit);
      return children.some((child, i) => child !== node.children![i])
        ? { ...node, children }
        : node;
    };
    const next = visit(tree);
    return changed ? next : tree;
  },
  nodes: {
    atlasDocumentLink: (node, children: ReactNode, key) => {
      const route = (node as DocumentLinkNode).route;
      if (!route) return children;
      return (
        <SurfaceLink key={key} href={toHash(route)} onClick={follow(route)}>
          {children}
        </SurfaceLink>
      );
    },
  },
};
