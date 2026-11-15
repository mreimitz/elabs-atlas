---
type: "Roadmap Item"
title: "Details card v2: name, description, docs ↗, status/metrics, composite peek; catalog pages wired"
description: "Details card v2: name, description, docs ↗, status/metrics, composite peek; catalog pages wired"
tags: ["roadmap","DG-25","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
release: "R1 (as is — see the R1 scope box)"
effort: "S (1–2 days)"
depends_on: ["DG-24","DG-22"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3.3, V9, V13"
---


## Delivery — 2026-09-28

Merged and pushed to origin/main at `dc698848`. Independent review passed; seven unit checks, 40 browser checks and four axe runs cover light/dark, desktop/phone, keyboard/focus and read-only behavior. Evidence: `../.evidence/roadmap-details/` and `../.evidence/roadmap-integration/details/`. The R1 contract below is complete; metrics and peek thumbnails remain outside this delivery.

## Current implementation contract — 2026-09-28

This section supersedes the older code snapshots and mock instructions below. Main `371e8ca8` already compiles `docs`, `status`, `catalogEntry`, and `component`. Implement against those actual contracts. The node's `catalogEntry` identifies its catalog source; an overridden icon must not silently change that identity. A custom legacy node may fall back to its icon. Explicit node description/docs overrides win, including clearing semantics already shipped.

Steps → checks:
1. Add a pure detail resolver over the current node/catalog contracts → focused precedence and unsafe-link tests.
2. Compose the card content using current ui primitives → description More/Less, docs and catalog links, status word+glyph, and a real Open diagram link for composites. Preserve the established anchoring and pointer/keyboard behavior.
3. Exercise compiled YAML rather than a query-flag mock → browser proof in light/dark, phone width, pointer focus preservation, `?`, Tab, Escape/return focus, safe-link handling and read-only behavior.
4. Run app gates, audit, independent review and local-mode smoke → merge/push this completed stream to main.

R1 boundaries: metrics remain cut by DG-26; composite peek thumbnails remain cut by DG-27. Neither is introduced by this older DG-25 snapshot. No new dependency or library change. Actual current APIs override historical line numbers and copied snippets. Stop and report a missing underlying primitive or an unresolved product decision; adapt routine API drift to the existing contracts.



# DG-25 Details card v2

> **R1 scope (orchestrator, 2026-09-27; `docs/2026-09-27-success-plan.md` §3.3 keeps DG-25 "as is").** The code below stands. Changes from the text below:
>
> - **Your own port, never :5180.** Every `http://localhost:5180` in step 7 means your dev server's port (the orchestrator gives it); :5180 is the maintainer's.
> - **25c:** `catalogService.get` is `undefined` until the first load settles (measured in DG-24's hardening). Run `const { catalogService } = await import("/src/catalog/catalog-service.ts"); await catalogService.ready(); catalogService.get("aws/glue")` inside an async IIFE.
> - **DG-24 shipped slimmed:** no in-app catalog edit and no `catalogService.update` — the card never used them. `View in catalog` still links to DG-24's read-only entry page.
> - **Descriptions are plain text** (findings §1) — ruled by the orchestrator, the maintainer can overturn it.
> - **Local mode (policy N2)** ends your gate: open Home, open a diagram, press `E`, edit, save, present, export — all still work.
> - The line "in parallel with DG-23" below is void: DG-23 (Home) now runs in week 5, after DG-26…28.

Read `docs/verified-apis.md` → **Atlas wave 1 — home and details card (DG-23, DG-25)** and **Wave 3 (DG-14 … DG-18)** → DG-18, then `src/interaction/details-card.tsx` as it is. DG-22 and DG-24 must be merged first: the card links with DG-22's `toHash` and reads DG-24's `useCatalogEntry`.

Every code block below is copied from branch `diagram/harden-w1-ui` (commit ca4311b0). On that branch two imports point at local stand-ins (`src/routes/dg22-stubs.ts`, and a stub `src/catalog/catalog-service.ts`); the blocks below already import the real modules instead. **Type the files in exactly as given.** Do not redesign. Do not copy the stand-in files.

## Finding

- v1's card (`interaction/details-card.tsx`, DG-18) is a ui `Popover` with a virtual anchor on the node's live box. It shows kind, title, subtitle, badges and the node's `href`. The anchoring, the open and close delays, `?` on a focused node, and Esc with focus back to the node all work and stay as they are.
- V9 asks for: the name, the description (the node's own wins over the catalog's), a docs link (the node's wins over the catalog's) opening in a new tab, a status and metrics row when present, and for a composite a peek thumbnail plus "Open component".
- **Already there:** `ArchNodeData` has `description?` and `href?` (`nodes/arch-node-data.ts`), and the dialect compiles both (`spec/dialect/normalize.ts` L154, L179; `spec/compile/compile-arch.ts` L232–233). So a node's own `description:` in YAML already reaches the card. `docs`, `status`, `metrics` and a composite's component path do **not** compile until DG-26; this item proves them with a dev-only fixture (step 4).
- **Markdown:** no light markdown renderer is allowed here. ui has `Prose*` display parts but no parser; editor's `./markdown` subpath pulls Milkdown, Streamdown and remark; `@elabs-ai/components-ai` is not an allowed app dependency. The description is plain text with paragraph breaks, clamped to three lines with a More/Less button (findings §1).
- **The catalog key is the node's icon.** A node's `icon:` holds `vendor/slug` (`aws/glue`), which is DG-24's `CatalogEntry.name`. `label` is the product name.
- **Examples:** `examples/lakehouse-aws.yaml` has `glue` (icon `aws/glue`), `s3-landing` (`aws/simple-storage-service`), `postgres-rds` and `iam`. No example uses `aws/lambda`, which the old acceptance named; `glue` replaces it.

## Design (binding)

- **One resolver.** `resolveNodeDetails(node, entry)` in `interaction/node-details.ts` returns the card's whole model, or `undefined` for a node with no card (zones, notes). It has no React, so another view can reuse it.
- **Precedence.** Description: node, then catalog. Docs: node `docs`, then node `href` (v0), then catalog `docs`; http(s) only (`safeHref`). "Link not checked yet" shows only when the link came from the catalog and the catalog marks it `docsUnverified`.
- **Header.** Mark (24 px), eyebrow ("AWS · Service" when the node has a `provider`, else the kind), the node's title as an h2, then one muted line: the catalog's product name when it differs from the title, else the node's subtitle.
- **Status is never colour alone.** `StatusBadge` with a custom status: Healthy (`CircleCheck`), Degraded (`TriangleAlert`), Down (`CircleX`), Planned (`CircleDashed`) — word plus glyph.
- **Metrics** are a `<dl>` in `text-meta` with `tabular-nums`. A number gets a unit (latency in ms, throughput per second, compact notation: 1840 → "1.8K/s"); a string shows as written.
- **Composite peek** renders only when the node names a component (`componentPathOf(data)`, the `component` key). The thumbnail is ui `Image` (160 px wide, 16:9) with a `Layers` glyph as the fallback, then an "Open component" link to `#d/<path>`. DG-27 supplies real thumbnails; DG-26 fills the key or changes that one function.
- **Links.** "Open docs" has `target="_blank" rel="noopener noreferrer"` and an sr-only "(opens in a new tab)". "View in catalog" goes to `#catalog/<vendor>/<slug>` when the icon has a catalog entry.
- **Width** `w-80`. The body is keyed by the node id, so More/Less resets when the card moves to another node.
- **DG-18's logic is untouched:** every `PopoverContent` prop and handler, `nodeRect`, the anchor ref and the store calls stay byte for byte.

## Steps

### 0. Preconditions

On a branch from `diagram/atlas-integrate` with DG-22 and DG-24 merged:

```sh
cd apps/diagram
grep -n "export function toHash" src/routes/use-hash.ts                        # 1 line
grep -nE "export (function|const) useCatalogEntry|export (interface|type) CatalogEntry" src/catalog/catalog-service.ts   # 2 lines
pnpm --filter @elabs-ai/diagram lint:local 2>&1 | tail -1                      # note the baseline count
```

**Check:** both greps find their lines. Write down the lint count; step 8 must match it.

### 1. `src/nodes/arch-node-data.ts` — the new fields

Insert after `export type ArchNodeVariant = "icon" | "card";` (and its blank line):

```ts
/** DG-25 (plan V13) — a node's run state, shown on the details card. DG-26 compiles it. */
export type ArchNodeStatus = "ok" | "degraded" | "down" | "planned";

/** DG-25 (plan V13) — a node's live figures; a number gets a unit on the card, a string shows as is. */
export interface ArchNodeMetrics {
  /** A number is milliseconds. */
  latency?: string | number;
  /** A number is events per second. */
  throughput?: string | number;
}
```

In `ArchNodeData`, replace the three lines

```ts
  /** Hover / inspector only — never drawn on the node. */
  description?: string;
  href?: string;
```

with

```ts
  /** Hover / inspector only — never drawn on the node. Wins over the catalog's (plan V9). */
  description?: string;
  /** v0's link (plan D9). The card treats it as `docs` when `docs` is absent. */
  href?: string;
  /** DG-25 (plan V9) — the product's documentation URL; wins over `href` and the catalog's. */
  docs?: string;
  /** DG-25 (plan V13). */
  status?: ArchNodeStatus;
  /** DG-25 (plan V13). */
  metrics?: ArchNodeMetrics;
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`.

### 2. `src/interaction/node-details.ts` (new)

```ts
/**
 * DG-25 — the details card's model, resolved in one place from the node's data and its catalog
 * entry (plan V9: the node overrides the catalog). React-free, so the inspector's read-only
 * header (DG-28) can use the same function.
 */
import type { Node } from "@elabs-ai/components-flow";
import type { CatalogEntry } from "../catalog/catalog-service";
import {
  ARCH_KIND_DEFAULT_ICON,
  ARCH_KIND_LABEL,
  ARCH_NODE_TYPE,
  type ArchMarkedKind,
  type ArchNodeData,
  type ArchNodeMetrics,
  type ArchNodeStatus,
} from "../nodes/arch-node-data";

/** Every kind but `note` (a note shows its whole text on the canvas). */
const MARKED_KINDS = Object.keys(ARCH_KIND_LABEL) as ArchMarkedKind[];

/** The node's kind when it is one the card describes; zones and notes have no card. */
export function detailKind(node: Node): ArchMarkedKind | undefined {
  return MARKED_KINDS.find((kind) => ARCH_NODE_TYPE[kind] === node.type);
}

/** `href` only when it is an absolute http(s) URL: the text is untrusted (a shared link). */
export function safeHref(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The workspace path of the component a collapsed composite instance shows (plan V3), read
 * from `data.component`. Nothing sets it before DG-26 except the `?details-fixture` page flag;
 * DG-26 either fills this key or changes this one function.
 */
export function componentPathOf(data: ArchNodeData): string | undefined {
  const path = data.component;
  return typeof path === "string" && path !== "" ? path : undefined;
}

export interface NodeDetails {
  kind: ArchMarkedKind;
  /** The node's own title — what this box is called in this diagram. */
  name: string;
  /** Kind label, prefixed by the provider when there is one: "AWS · Service". */
  eyebrow: string;
  provider?: string;
  /** The catalog's product name when it differs from `name` ("AWS Glue"). */
  product?: string;
  subtitle?: string;
  /** Always a name: the node's icon, else the kind's default. */
  icon: string;
  badges: readonly string[];
  /** Node `description` > catalog `description`. */
  description?: string;
  descriptionFrom?: "node" | "catalog";
  /** Node `docs` > node `href` (v0) > catalog `docs`; only http(s). */
  docs?: string;
  /** The docs link came from the catalog and the catalog could not verify it. */
  docsUnverified: boolean;
  status?: ArchNodeStatus;
  metrics?: ArchNodeMetrics;
  /** The catalog entry's page (`#catalog/<vendor>/<slug>`), when the icon has an entry. */
  catalog?: { vendor: string; slug: string };
  isComposite: boolean;
  /** Set exactly when `isComposite`. */
  componentPath?: string;
}

const STATUSES: readonly ArchNodeStatus[] = [
  "ok",
  "degraded",
  "down",
  "planned",
];

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function metricsOf(value: unknown): ArchNodeMetrics | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { latency, throughput } = value as Record<string, unknown>;
  const figure = (v: unknown) =>
    typeof v === "number" || (typeof v === "string" && v !== "")
      ? v
      : undefined;
  const metrics = { latency: figure(latency), throughput: figure(throughput) };
  return metrics.latency === undefined && metrics.throughput === undefined
    ? undefined
    : metrics;
}

/** The card's model, or `undefined` for a node that has no card (zones, notes). */
export function resolveNodeDetails(
  node: Node,
  entry: CatalogEntry | undefined,
): NodeDetails | undefined {
  const kind = detailKind(node);
  if (!kind) return undefined;
  const data = node.data as ArchNodeData;
  const own = text(data.description);
  const description = own ?? text(entry?.description);
  const ownDocs = safeHref(data.docs) ?? safeHref(data.href);
  const docs = ownDocs ?? safeHref(entry?.docs);
  const provider = text(data.provider);
  const product = text(entry?.label);
  const componentPath = componentPathOf(data);
  return {
    kind,
    name: data.title,
    eyebrow: provider
      ? `${provider} · ${ARCH_KIND_LABEL[kind]}`
      : ARCH_KIND_LABEL[kind],
    provider,
    product: product && product !== data.title ? product : undefined,
    subtitle: text(data.subtitle),
    icon: data.icon ?? ARCH_KIND_DEFAULT_ICON[kind],
    badges: data.badges ?? [],
    description,
    descriptionFrom: own ? "node" : description ? "catalog" : undefined,
    docs,
    docsUnverified:
      !ownDocs && docs !== undefined && entry?.docsUnverified === true,
    status: STATUSES.find((s) => s === data.status),
    metrics: metricsOf(data.metrics),
    catalog: entry ? { vendor: entry.vendor, slug: entry.slug } : undefined,
    isComposite: componentPath !== undefined,
    componentPath,
  };
}

/** A metric as the card prints it: a number gets its unit, a string shows as written. */
export function formatMetric(
  name: keyof ArchNodeMetrics,
  value: string | number,
  locale: string,
): string {
  if (typeof value === "string") return value;
  const number = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  return name === "latency"
    ? `${number.format(value)} ms`
    : `${number.format(value)}/s`;
}
```

**Check:** typecheck → `0`; `grep -c "from \"react\"" apps/diagram/src/interaction/node-details.ts` → `0`.

### 3. `src/interaction/use-canvas-interaction.ts` — one import line

`detailKind` moves out of `details-card.tsx` (step 5 removes it there). Replace

```ts
import { detailKind } from "./details-card";
```

with

```ts
import { detailKind } from "./node-details";
```

**Check:** after step 5, `grep -rln "detailKind" apps/diagram/src` lists exactly `interaction/node-details.ts` and `interaction/use-canvas-interaction.ts`.

### 4. `src/fixtures/details-fixture.ts` (new)

```ts
import type { Node } from "@elabs-ai/components-flow";
import type { ArchNodeData } from "../nodes/arch-node-data";

/**
 * DG-25 — node data the dialect cannot carry before DG-26 (`docs`, `status`, `metrics`, a
 * composite's `component`), laid over three nodes of `examples/lakehouse-aws.yaml` so the
 * details card can be proven in a browser. Dev only, and only with `?details-fixture` in the
 * page URL; it changes what the CARD reads, never the canvas. DG-26 deletes this file once
 * the dialect compiles the same keys (same pattern as DG-20's `?composite-mock`).
 */
export const DETAILS_FIXTURE_PARAM = "details-fixture";

const FIXTURE: Record<string, Partial<ArchNodeData>> = {
  "s3-landing": {
    description:
      "Raw extracts land here first, one prefix per source system and day. Nothing reads this bucket except the Glue crawlers and the Databricks ingest jobs.\n\nObjects expire after 30 days; the curated bucket keeps the cleaned copies. Access is limited to the ingest role — analysts never see the landing zone.",
    docs: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html",
    status: "degraded",
    metrics: { latency: 120, throughput: 1840 },
  },
  "postgres-rds": { status: "planned", metrics: { latency: "p95 40 ms" } },
  iam: { component: "components/identity.yaml" },
};

function fixtureOn(): boolean {
  return (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).has(DETAILS_FIXTURE_PARAM)
  );
}

/** The node the card should describe: itself, or itself with the fixture's data on top. */
export function withDetailsFixture(node: Node): Node {
  const patch = fixtureOn() ? FIXTURE[node.id] : undefined;
  return patch ? { ...node, data: { ...node.data, ...patch } } : node;
}
```

**Check:** typecheck → `0`.

### 5. `src/interaction/details-card.tsx` — the new content

Replace the whole file with:

```tsx
import { useId, useRef, useState } from "react";
import type { Node } from "@elabs-ai/components-flow";
import {
  Badge,
  Button,
  Heading,
  Image,
  Popover,
  PopoverAnchor,
  PopoverContent,
  StatusBadge,
  Text,
  cn,
  useLocale,
  type CustomStatus,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  ExternalLink,
  Layers,
  TriangleAlert,
} from "lucide-react";
import { useCatalogEntry } from "../catalog/catalog-service";
import { withDetailsFixture } from "../fixtures/details-fixture";
import { ArchMark } from "../nodes/arch-mark";
import type {
  ArchNodeData,
  ArchNodeMetrics,
  ArchNodeStatus,
} from "../nodes/arch-node-data";
import { focusCanvasElement } from "../panes/focus-canvas";
import { toHash } from "../routes/use-hash";
import { fileUrl, thumbPathOf } from "../workspace/client";
import {
  interactionActions,
  useInteraction,
  type InteractionState,
} from "./interaction-store";
import {
  formatMetric,
  resolveNodeDetails,
  type NodeDetails,
} from "./node-details";

/** The card's strings, in one place (`conventions/i18n-strings`). */
const CARD_LABELS = {
  docs: "Open docs",
  newTab: "(opens in a new tab)",
  docsUnverified: "Link not checked yet",
  more: "More",
  less: "Less",
  inCatalog: "View in catalog",
  openComponent: "Open component",
  metrics: "Metrics",
  metric: { latency: "Latency", throughput: "Throughput" },
  status: {
    ok: "Healthy",
    degraded: "Degraded",
    down: "Down",
    planned: "Planned",
  },
} as const;

/** Status is never colour alone (WCAG 1.4.1): each carries its own glyph and its word. */
const STATUS_BADGE: Record<ArchNodeStatus, CustomStatus> = {
  ok: { label: CARD_LABELS.status.ok, tone: "success", icon: CircleCheck },
  degraded: {
    label: CARD_LABELS.status.degraded,
    tone: "warning",
    icon: TriangleAlert,
  },
  down: { label: CARD_LABELS.status.down, tone: "destructive", icon: CircleX },
  planned: {
    label: CARD_LABELS.status.planned,
    tone: "neutral",
    icon: CircleDashed,
  },
};

/** The metrics in the order the card prints them. */
const METRIC_ORDER: readonly (keyof ArchNodeMetrics)[] = [
  "latency",
  "throughput",
];

/** Past this many characters (or with a second paragraph) the description clamps to 3 lines. */
const DESCRIPTION_CLAMP_CHARS = 160;

function nodeRect(id: string | undefined): DOMRect {
  const element =
    id === undefined
      ? null
      : document.querySelector(
          `.react-flow__node[data-id="${CSS.escape(id)}"]`,
        );
  return element?.getBoundingClientRect() ?? new DOMRect();
}

/**
 * Plain text with paragraph breaks (blank lines): 3 lines, then "More".
 * P4: library gap — ui has no light markdown renderer (only `Prose*` parts); editor's
 * `MarkdownPreview` is a whole-document renderer with a heavy subpath (DG-25 findings).
 */
function CardDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  // Blank lines stay paragraph breaks (`whitespace-pre-line`); runs of them collapse to one.
  const body = text.trim().replace(/\n\s*\n/g, "\n\n");
  const long = body.includes("\n\n") || body.length > DESCRIPTION_CLAMP_CHARS;
  return (
    <div
      className="flex flex-col items-start gap-1"
      data-slot="details-card-description"
    >
      <Text
        id={id}
        className={cn(
          "break-words whitespace-pre-line",
          long && !expanded && "line-clamp-3",
        )}
      >
        {body}
      </Text>
      {long ? (
        <Button
          variant="link"
          size="sm"
          className="px-0"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? CARD_LABELS.less : CARD_LABELS.more}
        </Button>
      ) : null}
    </div>
  );
}

function CardMetrics({ metrics }: { metrics: ArchNodeMetrics }) {
  const { locale } = useLocale();
  return (
    <dl
      aria-label={CARD_LABELS.metrics}
      className="flex flex-wrap gap-x-3 gap-y-1 text-meta"
    >
      {METRIC_ORDER.map((name) => {
        const value = metrics[name];
        return value === undefined ? null : (
          <div key={name} className="flex gap-1">
            <dt className="text-muted-foreground">
              {CARD_LABELS.metric[name]}
            </dt>
            <dd className="text-foreground tabular-nums">
              {formatMetric(name, value, locale)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** The composite peek (plan §3.3): the component's saved thumbnail and the way into it. */
function CompositePeek({ path }: { path: string }) {
  return (
    <div
      className="flex flex-col items-start gap-1"
      data-slot="details-card-peek"
    >
      <div className="w-40 overflow-hidden rounded-md border border-border bg-background">
        <Image
          src={fileUrl(thumbPathOf(path))}
          alt=""
          aspectRatio={16 / 9}
          fit="contain"
          fallback={
            <span className="flex size-full items-center justify-center bg-muted text-muted-foreground">
              <Layers aria-hidden="true" className="size-6" />
            </span>
          }
        />
      </div>
      <Button asChild variant="link" size="sm" className="px-0">
        <a href={toHash({ kind: "doc", path })}>{CARD_LABELS.openComponent}</a>
      </Button>
    </div>
  );
}

function CardBody({
  details,
  titleId,
}: {
  details: NodeDetails;
  titleId: string;
}) {
  const secondLine = details.product ?? details.subtitle;
  return (
    <>
      <div className="flex items-start gap-3">
        <ArchMark icon={details.icon} size={24} />
        <div className="flex min-w-0 flex-col">
          <Text variant="eyebrow" tone="muted" as="span">
            {details.eyebrow}
          </Text>
          <Heading
            level={2}
            size="subtitle"
            id={titleId}
            className="break-words"
          >
            {details.name}
          </Heading>
          {secondLine ? (
            <Text variant="meta" tone="muted" as="span">
              {secondLine}
            </Text>
          ) : null}
        </div>
      </div>
      {details.status || details.metrics ? (
        <div
          className="flex flex-wrap items-center gap-2"
          data-slot="details-card-status"
        >
          {details.status ? (
            <StatusBadge status={STATUS_BADGE[details.status]} size="sm" />
          ) : null}
          {details.metrics ? <CardMetrics metrics={details.metrics} /> : null}
        </div>
      ) : null}
      {details.description ? (
        <CardDescription text={details.description} />
      ) : null}
      {details.badges.length ? (
        <div className="flex flex-wrap gap-1">
          {details.badges.map((badge) => (
            <Badge key={badge} variant="outline">
              {badge}
            </Badge>
          ))}
        </div>
      ) : null}
      {details.isComposite && details.componentPath ? (
        <CompositePeek path={details.componentPath} />
      ) : null}
      {details.docs || details.catalog ? (
        <div
          className="flex flex-wrap items-center gap-x-3"
          data-slot="details-card-links"
        >
          {details.docs ? (
            <Button asChild variant="link" size="sm" className="px-0">
              <a href={details.docs} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                {CARD_LABELS.docs}
                <span className="sr-only">{CARD_LABELS.newTab}</span>
              </a>
            </Button>
          ) : null}
          {details.catalog ? (
            <Button asChild variant="link" size="sm" className="px-0">
              <a
                href={toHash({
                  kind: "catalog",
                  vendor: details.catalog.vendor,
                  entry: details.catalog.slug,
                })}
              >
                {CARD_LABELS.inCatalog}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
      {details.docsUnverified ? (
        <Text variant="meta" tone="muted" as="span">
          {CARD_LABELS.docsUnverified}
        </Text>
      ) : null}
    </>
  );
}

export interface DetailsCardProps {
  /** The canvas's nodes (DiagramCanvas's state). */
  nodes: readonly Node[];
}

/**
 * DG-18 — a node's details (plan D9: `description`, `href`, badges) beside the node.
 * A ui `Popover`, not `HoverCard`: HoverCard opens on its trigger's pointer and focus only
 * and has no anchor part, and the card must open from the canvas's own hover (React Flow
 * `onNodeMouseEnter`) and from `?` on a focused node. The anchor is virtual — the node's
 * live box — and `updatePositionStrategy="always"` keeps the card on the node while the
 * canvas pans or zooms. Portaled out of the canvas, so the export never contains it.
 * P4: library gap — ui `HoverCard` has no anchor part and no portal; flow has no node details
 * card. docs/findings/DG-18-interactive-layer.md §1.
 * DG-25 — the content is `resolveNodeDetails` (node > catalog, plan V9); the anchoring,
 * focus and open/close logic below is DG-18's, unchanged.
 */
export function DetailsCard({ nodes }: DetailsCardProps) {
  const card = useInteraction((s) => s.card);
  const titleId = useId();
  // The card being closed: `onCloseAutoFocus` runs after the store already says `null`.
  const shown = useRef<InteractionState["card"]>(null);
  if (card) shown.current = card;
  const anchor = useRef({
    getBoundingClientRect: () => nodeRect(shown.current?.id),
  });
  const content = useRef<HTMLDivElement>(null);

  const found = card
    ? nodes.find((n) => n.id === card.id && !n.hidden)
    : undefined;
  const node = found ? withDetailsFixture(found) : undefined;
  const entry = useCatalogEntry((node?.data as ArchNodeData | undefined)?.icon);
  const details = node ? resolveNodeDetails(node, entry) : undefined;

  return (
    <Popover
      open={details !== undefined}
      onOpenChange={(open) => {
        if (!open) interactionActions.closeCard();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      {node && details ? (
        <PopoverContent
          ref={content}
          side="right"
          align="start"
          collisionPadding={8}
          updatePositionStrategy="always"
          aria-labelledby={titleId}
          data-slot="details-card"
          data-diagram-export="exclude"
          className="flex w-80 flex-col gap-3"
          // Mouse events, not pointer events: React Flow's `onNodeMouseLeave` is a mouse event,
          // and a pointer event fires before it — the card would keep itself open, then close.
          onMouseEnter={interactionActions.keepCard}
          onMouseLeave={interactionActions.leave}
          // A pointer card must not take focus from the canvas; a keyboard card does, so Tab
          // reaches its link and Esc closes it.
          onOpenAutoFocus={(event) => {
            if (card?.by !== "keyboard") event.preventDefault();
          }}
          // P4: library gap — no Radix trigger, so Radix would return focus to whatever held
          // it before (or `<body>`). A keyboard card hands focus back to its node, unless the
          // person already moved it elsewhere (Tab out of the card).
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const closed = shown.current;
            const active = document.activeElement;
            const lost =
              active === null ||
              active === document.body ||
              content.current?.contains(active);
            if (closed?.by === "keyboard" && lost)
              focusCanvasElement(closed.id);
          }}
        >
          <CardBody key={node.id} details={details} titleId={titleId} />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
```

What changed against DG-18's file: `detailKind` and `safeHref` moved to `node-details.ts`; the model comes from `resolveNodeDetails`; `open` is `details !== undefined` (the same condition as before: a node with a card kind); the class is `flex w-80 flex-col gap-3` (was `flex flex-col gap-2`); the body is `CardBody`. Every `PopoverContent` prop and handler is DG-18's.

**Check:** typecheck → `0`; `git diff -- apps/diagram/src/interaction/details-card.tsx | grep -E "^[-+].*(onOpenAutoFocus|onCloseAutoFocus|updatePositionStrategy|collisionPadding|virtualRef|onMouseEnter|onMouseLeave)"` prints nothing (those lines did not change).

### 6. `docs/findings/DG-25-details-card-v2.md` (new)

```md
# DG-25 — details card v2: library gaps

## 1. No light markdown renderer (P4)

A catalog or node description is short prose, sometimes with a second paragraph. ui has
`Prose*` display parts but no parser; `@elabs-ai/components-editor/markdown` pulls in
Milkdown, Streamdown and remark; `@elabs-ai/components-ai` (`MarkdownView`) is not an
allowed app dependency. The card shows plain text with paragraph breaks
(`whitespace-pre-line`), clamped to three lines with a More/Less button. A small
`MarkdownText` in ui (inline marks and links only) would close this.

## 2. The composite key is provisional

The card shows a composite peek when `data.component` names a workspace file
(`componentPathOf` in `interaction/node-details.ts`). Nothing compiles that key yet; the
`?details-fixture` page flag sets it on `iam`. DG-26 fills the key or changes that one
function; DG-27 extends `detailKind` if composites get their own node type. DG-20's
`?composite-mock` node carries `data.composite` instead, so it shows no peek.
```

**Check:** `grep -c "P4" apps/diagram/docs/findings/DG-25-details-card-v2.md` → `1`.

### 7. Browser checks

Dev server `pnpm --filter @elabs-ai/diagram dev` (http://localhost:5180). Read `docs/verified-apis.md` → **Browser checks** first. Open a card by keyboard: focus the node, then press `?`:

```js
document.querySelector('.react-flow__node[data-id="s3-landing"]').focus();
// then agent-browser `press ?`, and read:
document
  .querySelector('[data-slot="details-card"]')
  ?.innerText.replace(/\n+/g, " | ");
```

- **25a — fixture node, light theme.** Open `http://localhost:5180/?details-fixture#d/examples/lakehouse-aws.yaml` (the page flag goes before the hash). Open the card on `s3-landing`. Expected, in this order: `DATA STORE`, `S3 — landing`, one muted line (the catalog's product name for `aws/simple-storage-service` when it differs from the title, else `Object storage`), `Degraded`, `Latency`, `120 ms`, `Throughput`, `1.8K/s`, the description starting "Raw extracts land here first", `More`, `Open docs`, `(opens in a new tab)`, and `View in catalog` when DG-24 has that entry. The docs link's `href` is the fixture's S3 URL (the node's link wins over the catalog's) and its `target` is `_blank`. Focus is on `More`. Screenshot.
- **25b — More/Less and Esc.** Press Enter on `More`: the button reads `Less`, has `aria-expanded="true"`, and the second paragraph ("Objects expire after 30 days…") shows. Press Esc: `[data-slot="details-card"]` is gone and `document.activeElement` is the node with `data-id="s3-landing"`.
- **25c — catalog path, no fixture.** Open `http://localhost:5180/#d/examples/lakehouse-aws.yaml` (no page flag). First run `(await import("/src/catalog/catalog-service.ts")).catalogService.get("aws/glue")` inside an async IIFE: it must have a `description`. Open the card on `glue`: it shows that description, `Open docs` with the catalog's URL, and `View in catalog` with `href="#catalog/aws/glue"`.
- **25d — status, text metrics, composite.** With the page flag: `postgres-rds` shows `Planned` and `Latency p95 40 ms`; `iam` shows the peek (a `Layers` glyph in a 160 px box, because `components/identity.yaml` has no thumbnail) and `Open component` with `href="#d/components/identity.yaml"`. Do not click it (the file does not exist). Screenshot `iam`.
- **25e — the node's own description from YAML.** Enter edit mode, add `description: Our own words for Glue.` under `glue` in the editor. The card on `glue` shows that text, not the catalog's. Undo until the line is gone, then confirm `git status --short apps/diagram/workspace` prints nothing (autosave wrote the original back).
- **25f — no page flag, no new rows.** Without the flag, the card on `s3-landing` shows no status, no metrics and no peek.
- **25g — dark theme.** Switch to dark with the top bar's theme control and repeat 25a. Screenshot.
- **25h — pointer.** Hover `glue` with the mouse: the card opens after DG-18's delay and does **not** take focus (`document.activeElement` is not inside `[data-slot="details-card"]`).

**Check:** each expected value above; screenshots of 25a, 25d and 25g in the PR.

### 8. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # the count from step 0, no new warning
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

**Check:** all four as commented; `git diff --name-only diagram/atlas-integrate -- apps/diagram` lists only paths in `touches`.

## Acceptance

- Hovering `glue` shows the catalog's description, a docs link that opens in a new tab, and "View in catalog" (25c, 25h).
- A node's own description overrides the catalog's, from YAML (25e) and from the fixture (25a).
- Status shows a word and a glyph; metrics print with units; a composite shows its peek and "Open component" (25a, 25d).
- Keyboard: `?` opens, Tab reaches More and the links, Enter toggles More/Less, Esc closes and focus returns to the node (25b).
- Screenshots in light and dark (25a, 25g); step 8's gates pass.

## Test / gate

Step 8's four commands and step 7's recorded checks.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- `toHash` is missing from `routes/use-hash.ts`, or its route kinds differ from `{ kind: "doc", path }` and `{ kind: "catalog", vendor, entry }`: stop and report the names DG-22 shipped.
- `useCatalogEntry` or `CatalogEntry` is missing or named differently: stop. If only the argument type differs (it does not accept `undefined`), pass `icon ?? ""` and note it in the findings.
- `catalogService.get("aws/glue")` has no description, so 25c cannot be shown: stop and report (DG-24's aws fill is not done).
- Keeping DG-18's behaviour would need a change to any `PopoverContent` prop or handler: stop.
- Anything needs a new dependency (a markdown library): stop — findings §1 is the route.

## Notes for later items

- **DG-26** compiles `docs`, `status`, `metrics` and the composite's component path, then deletes `fixtures/details-fixture.ts` and its one call in `details-card.tsx`; `componentPathOf` is the one place to change if the key is not `component`.
- **DG-27** supplies the component thumbnails the peek shows (the file at `thumbPathOf(componentPath)`, a light 480×270 PNG since d2f7f0e2 — never hard-code the suffix) and extends `detailKind` if composites get a node type of their own.
- **DG-28** can reuse `resolveNodeDetails` for the inspector's read-only header.
- **DG-33** (live ops) can reuse the `STATUS_BADGE` words and glyphs for status on the canvas.

## Orchestrator notes and carry-forward (folded in)

- Sonnet. This rewrite is the hardening the orchestrator note asked for.
- **Runs after DG-35 → DG-24** in its lane, in parallel with DG-23; it shares no file with DG-23.
- **DG-18 kept:** only the card's content changes; the old note "do not touch the popover anchoring logic" is step 5's Check.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-25-details-card-v2.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-25
title: "Details card v2: name, description, docs ↗, status/metrics, composite peek; catalog pages wired"
status: done
release: R1 (as is — see the R1 scope box)
priority: P0
effort: S (1–2 days)
wave: 1
depends_on: [DG-24, DG-22]
blocks: [DG-33]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/nodes/arch-node-data.ts (existing — adds `ArchNodeStatus`, `ArchNodeMetrics`; `docs`, `status`, `metrics` on `ArchNodeData`)
  - apps/diagram/src/interaction/node-details.ts (new — `resolveNodeDetails`; `detailKind` and `safeHref` move here from details-card)
  - apps/diagram/src/interaction/use-canvas-interaction.ts (existing, DG-18 — one import line)
  - apps/diagram/src/fixtures/details-fixture.ts (new — dev-only `?details-fixture` page flag; DG-26 deletes it)
  - apps/diagram/src/interaction/details-card.tsx (existing, DG-18 — the content only; anchoring, delays and focus stay)
  - apps/diagram/docs/findings/DG-25-details-card-v2.md (new)
  - apps/diagram/src/catalog/catalog-service.ts (read only — DG-24's `useCatalogEntry`, `CatalogEntry`)
  - apps/diagram/src/routes/use-hash.ts (read only — DG-22's `toHash`)
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §3.3, V9, V13
hardened: 2026-09-27 against diagram/atlas-integrate 61702bd1 (re-checked at d2f7f0e2 — the files above are unchanged; thumbnails became PNG, and the card only calls `thumbPathOf`); the code below is branch diagram/harden-w1-ui (ca4311b0) — typechecked, linted at the 12-warning baseline, audited, Prettier-clean; driven in Chromium on :5193, light and dark, with local stand-ins for DG-22's `toHash` and DG-24's catalog service
```
