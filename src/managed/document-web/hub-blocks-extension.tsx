/**
 * DG-377 (RS-33 contract 4 sections 2 and 4): the Web presentation's hub blocks, as a renderer
 * extension over the text the renderer is given. Rendering only: the text is never changed.
 *
 * - A directory list or table (`directory.ts`) is drawn as rows on the one directory template
 *   (`--atlas-directory-columns`, `web-archetypes.css`): the title (the link, with its asset
 *   icon), the purpose, and the meta (the resolved asset's state and date, `directory-meta.ts`).
 *   A link the reader may not open keeps its words, is no link and shows no meta. The block
 *   opens with its row count.
 * - A routes list is drawn as cards: the label (a link to the chain's first document), "N
 *   documents", the chain inside.
 * - Tables whose header cells are equal share one column template (`shared-tables.ts`).
 * - In a hub, a heading M2 drops (`include-headings.ts`) is drawn as an empty anchor at its own
 *   place, so the block's `data-offset` (where the section menu and section links go) stays.
 *
 * Every made node keeps the position of the node it replaces, so the Web layout (which runs after
 * it) still finds and places the block. Run it after the document-links extension or before it:
 * both draw the same links (`atlasDocumentLink` keeps the link's `url`).
 */
import type { CSSProperties, ReactNode } from "react";
import { Badge, Card } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../../documentation/documentation-markdown";
import { parseDocumentLink } from "../../../server/managed/research-bundle.mjs";
import { toHash } from "../../routes/use-hash";
import { documentLinkRoute } from "../bundle-parts-extension";
import type { Archetype } from "./archetype";
import { directoryForm, type DirectoryNode } from "./directory";
import {
  metaDate,
  useDirectoryMeta,
  type DirectoryMeta,
} from "./directory-meta";
import { m2Dropped } from "./include-headings";
import { sharedTableAt } from "./shared-tables";

/** The words the hub blocks draw. */
export const HUB_LABELS = {
  rows: (n: number) => `${n} document${n === 1 ? "" : "s"}`,
  published: "Published",
  draft: "Draft",
  restricted: "Not available to you",
} as const;

type Node = MarkdownNode & { [key: string]: unknown };

const offsetOf = (node: MarkdownNode) => node.position?.start?.offset;

const isAssetLink = (node: MarkdownNode) =>
  (node.type === "link" || node.type === "atlasDocumentLink") &&
  parseDocumentLink(node.url) !== null;

/** A link to a document, drawn by `DirectoryLink`; its children are the link's words. */
function directoryLink(node: MarkdownNode): Node {
  return {
    type: "atlasDirectoryLink",
    url: node.url,
    documentId: parseDocumentLink(node.url)!.documentId,
    children: node.children ?? [],
    position: node.position,
  };
}

const linksIn = (nodes: readonly MarkdownNode[]): MarkdownNode[] =>
  nodes.map((node) =>
    isAssetLink(node)
      ? directoryLink(node)
      : node.children
        ? { ...node, children: linksIn(node.children) }
        : node,
  );

function directoryNode(node: MarkdownNode): Node | null {
  const shape = directoryForm(node as DirectoryNode);
  if (shape.form === "directory")
    return {
      type: "atlasDirectory",
      position: node.position,
      count: shape.rows.length,
      children: shape.rows.map((row) => ({
        type: "atlasDirectoryRow",
        documentId: row.documentId,
        children: [
          directoryLink(row.link as MarkdownNode),
          {
            type: "atlasDirectoryPurpose",
            children: linksIn(row.purposeNodes as MarkdownNode[]),
          },
        ],
      })) as Node[],
    };
  if (shape.form === "routes") {
    const items = node.children ?? [];
    return {
      type: "atlasRoutes",
      position: node.position,
      children: shape.cards.map((card, i) => {
        const inline = items[i]?.children?.[0]?.children ?? [];
        const chain = inline.slice(inline.findIndex(isAssetLink));
        return {
          type: "atlasRouteCard",
          label: card.label,
          count: card.links.length,
          url: card.links[0]!.target,
          documentId: card.links[0]!.documentId,
          children: [{ type: "atlasRouteChain", children: linksIn(chain) }],
        };
      }) as Node[],
    };
  }
  return null;
}

/** The Web presentation's hub blocks for `text` (the text the renderer is given). */
export function hubBlocksExtension(
  text: string,
  archetype: Archetype,
): MarkdownExtension {
  return {
    transform: (tree) => {
      const shared = sharedTableAt(text);
      const dropped = new Map(
        m2Dropped(text, archetype).map((d) => [d.offset, d]),
      );
      let changed = false;
      const visit = (node: MarkdownNode): MarkdownNode => {
        const at = offsetOf(node);
        if (node.type === "list" || node.type === "table") {
          const made = directoryNode(node);
          if (made) {
            changed = true;
            return made;
          }
        }
        if (node.type === "table" && at !== undefined && shared.has(at)) {
          changed = true;
          return {
            type: "atlasSharedTable",
            position: node.position,
            widths: shared.get(at)!.widths,
            children: [node],
          } as Node;
        }
        if (node.type === "heading" && at !== undefined && dropped.has(at)) {
          changed = true;
          const heading = dropped.get(at)!;
          return {
            type: "atlasDroppedHeading",
            position: node.position,
            anchorId: heading.id,
            words: heading.text,
          } as Node;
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
      atlasDirectory: (node, children, key) => (
        <div key={key} data-slot="atlas-directory">
          <p data-part="count">
            {HUB_LABELS.rows((node as Node).count as number)}
          </p>
          <ul role="list" data-part="rows">
            {children}
          </ul>
        </div>
      ),
      atlasDirectoryRow: (node, children, key) => (
        <DirectoryRow
          key={key}
          documentId={(node as Node).documentId as string}
        >
          {children}
        </DirectoryRow>
      ),
      atlasDirectoryPurpose: (_node, children, key) => (
        <span key={key} data-part="purpose">
          {children}
        </span>
      ),
      atlasDirectoryLink: (node, children, key) => (
        <DirectoryLink
          key={key}
          url={(node as Node).url as string}
          documentId={(node as Node).documentId as string}
        >
          {children}
        </DirectoryLink>
      ),
      atlasRoutes: (_node, children, key) => (
        <ul key={key} role="list" data-slot="atlas-routes">
          {children}
        </ul>
      ),
      atlasRouteCard: (node, children, key) => {
        const card = node as Node;
        return (
          <li key={key} data-part="route">
            <Card data-slot="atlas-route-card">
              <span data-part="label">
                <DirectoryLink
                  url={card.url as string}
                  documentId={card.documentId as string}
                >
                  {card.label as string}
                </DirectoryLink>
              </span>
              <span data-part="count">
                {HUB_LABELS.rows(card.count as number)}
              </span>
              {children}
            </Card>
          </li>
        );
      },
      atlasRouteChain: (_node, children, key) => (
        <span key={key} data-part="chain">
          {children}
        </span>
      ),
      atlasSharedTable: (node, children, key) => {
        const widths = (node as Node).widths as number[];
        const style = Object.fromEntries(
          widths.map((w, i) => [`--atlas-table-col-${i + 1}`, `${w}%`]),
        ) as CSSProperties;
        return (
          <div
            key={key}
            data-slot="atlas-shared-table"
            data-columns={widths.length}
            style={style}
          >
            {children}
          </div>
        );
      },
      atlasDroppedHeading: (node, _children, key) => {
        const heading = node as Node;
        return (
          <span
            key={key}
            data-slot="atlas-dropped-heading"
            id={(heading.anchorId as string | null) ?? undefined}
            data-words={heading.words as string}
            aria-hidden="true"
          />
        );
      },
    },
  };
}

function DirectoryRow({
  documentId,
  children,
}: {
  documentId: string;
  children: ReactNode;
}) {
  const meta = useDirectoryMeta(documentId);
  const [title, purpose] = Array.isArray(children)
    ? children
    : [children, null];
  return (
    <li data-slot="atlas-directory-row" data-meta={meta.status}>
      <span data-part="title">{title}</span>
      {purpose}
      <span data-part="meta">
        <RowMeta meta={meta} />
      </span>
    </li>
  );
}

function RowMeta({ meta }: { meta: DirectoryMeta }) {
  if (meta.status !== "ready") return null;
  const date = metaDate(meta.date);
  return (
    <>
      <Badge
        variant={meta.state === "published" ? "secondary" : "info"}
        data-state={meta.state}
      >
        {HUB_LABELS[meta.state]}
      </Badge>
      {date ? <time dateTime={meta.date ?? undefined}>{date}</time> : null}
    </>
  );
}

/** A directory's link: a link the reader may open, else its words alone. */
function DirectoryLink({
  url,
  documentId,
  children,
}: {
  url: string;
  documentId: string;
  children: ReactNode;
}) {
  const meta = useDirectoryMeta(documentId);
  const route = documentLinkRoute(url);
  if (meta.status === "restricted" || !route)
    return (
      <span data-part="restricted" title={HUB_LABELS.restricted}>
        {children}
      </span>
    );
  return <SurfaceLink href={toHash(route)}>{children}</SurfaceLink>;
}
