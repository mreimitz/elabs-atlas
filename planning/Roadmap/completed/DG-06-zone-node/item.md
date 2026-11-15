---
type: "Roadmap Item"
title: "ZoneNode: kind × owner × provider boundary styles, header, collapse, auto-fit to children"
description: "ZoneNode: kind × owner × provider boundary styles, header, collapse, auto-fit to children"
tags: ["roadmap","DG-06","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2–3 days)"
depends_on: ["DG-03"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D3, §4 zones; docs/review/2026-09-26-research.md §3; apps/diagram/docs/verified-apis.md → flow"
---


# DG-06 ZoneNode

Read `docs/verified-apis.md` → flow, then `packages/flow/src/flow-group-node/flow-group-node.tsx` **in full** (header, collapse toggle, `NodeResizer`, `useDirectChildCount`, the `groupPortClassName` retint) — the zone node is that component's shape with a boundary vocabulary.

## Finding

- `FlowGroupNode` gives collapse (`useFlowGroups().collapseGroup/expandGroup/toggleCollapse`), a live child count from `parentLookup`, `NodeResizer`, and one look. It has no boundary kind or owner, and React Flow never resizes a parent to fit children (`getNodesBounds` + padding is ours).
- D3 vocabulary: `kind` = `cloud-account | region | vnet | subnet | cluster | on-prem | datacenter | trust-boundary | generic`; `owner` = `customer | saas | hosted | partner`; `provider` = a vendor key. Owner and kind must survive greyscale (WCAG 1.4.1): border style + an owner word in the header.

## Steps

1. `zone-data.ts`:
   ```ts
   export type ZoneKind = "cloud-account" | "region" | "vnet" | "subnet" | "cluster" | "on-prem" | "datacenter" | "trust-boundary" | "generic";
   export type ZoneOwner = "customer" | "saas" | "hosted" | "partner";
   export interface ZoneData extends Record<string, unknown> {
     title: string; subtitle?: string; kind: ZoneKind; owner: ZoneOwner; provider?: string; icon?: string;
     collapsed?: boolean; direction?: "LR" | "TB"; sizing?: "auto" | "manual"; classes?: string[];
   }
   export const ZONE_NODE_TYPE = "arch/zone" as const;
   export type ZoneNode = Node<ZoneData, typeof ZONE_NODE_TYPE>;
   ```
2. `zone-variants.ts`: one `cva` with two axes.
   `owner`: `customer` → `bg-surface-muted border-solid`; `saas` → `bg-card border-solid` + hatch (see step 3); `hosted` → `bg-background border-dotted`; `partner` → `bg-background border-dashed`.
   `kind`: `cloud-account` → `rounded-xl border-2`; `region` → `rounded-lg border`; `vnet` → `rounded-md border`; `subnet` → `rounded border`; `cluster` → `rounded-lg border`; `on-prem`/`datacenter` → `rounded-none border-2`; `trust-boundary` → `rounded-lg border-2 border-border-strong border-dashed` (the dashed here wins over owner: put `trust-boundary` classes last via `compoundVariants`); `generic` → `rounded-md border`.
   Colour comes only from `border-border` / `border-border-strong` and the fills above; provider tint is a header rail (`border-s-2 border-s-<tone>` is not available per provider — use `border-s-border-strong` and the provider mark; record "provider accent token" as a finding).
   **Check:** `lint:local` (cva present, no hand-rolled class strings).
3. Hatch for `saas`: check `packages/tokens/src/decoration.css` for an existing hatch/stripe utility (grep `hatch`, `stripe`, `decoration`). If one exists, apply it to a `::before` layer as the tokens README describes; if none, **skip the hatch**, keep `border-solid` + the owner word, and write the finding "hatch utility needed" — do not inline an SVG pattern.
4. `zone-node.tsx` — structure copied from `FlowGroupNode`:
   ```tsx
   export function ZoneNode({ id, data, selected }: NodeProps<ZoneNode>) {
     const { toggleCollapse } = useFlowGroups();
     const count = useDirectChildCount(id);            // copy the selector from flow-group-node.tsx
     return (
       <FlowNodeCard className={cn(zoneVariants({ owner: data.owner, kind: data.kind }), "h-full w-full min-w-40")} data-slot="arch-zone" selected={selected} tone="neutral">
         <NodeResizer isVisible={selected && !data.collapsed} minWidth={160} minHeight={80} handleClassName={…copy resizerHandleClassName…} lineClassName="!border-border" />
         <FlowPort position={Position.Left} type="target" port="in" className={groupPortClassName} />
         <FlowPort position={Position.Right} type="source" port="out" className={groupPortClassName} />
         <header className="flex h-10 items-center gap-2 px-3">
           {data.provider ? <ServiceLogo name={`${data.provider}/${data.provider}`} size={16} variant="mono" decorative /> : <LucideByName name={KIND_GLYPH[data.kind]} size={16} />}
           <span className="min-w-0 truncate text-caption font-medium">{data.title}</span>
           {data.subtitle && <span className="truncate text-meta text-muted-foreground">{data.subtitle}</span>}
           <Badge variant="outline" className="ms-auto text-meta uppercase">{OWNER_LABEL[data.owner]}</Badge>
           <span className="text-meta tabular-nums text-muted-foreground">{count}</span>
           <IconButton aria-expanded={!data.collapsed} aria-label={data.collapsed ? "Expand zone" : "Collapse zone"} className="nodrag" onClick={() => toggleCollapse(id)} size="xs" variant="ghost">{data.collapsed ? <ChevronRight/> : <ChevronDown/>}</IconButton>
         </header>
       </FlowNodeCard>
     );
   }
   ```
   `KIND_GLYPH`: cloud-account `cloud`, region `globe`, vnet/subnet `network`, cluster `layers`, on-prem/datacenter `building`, trust-boundary `shield`, generic `box`. `OWNER_LABEL`: Customer managed / SaaS / Hosted / Partner. Confirm `IconButton` `size`/`variant` values in `packages/ui/src/components/icon-button`.
   **Check:** renders in a scratch canvas with three nested zones; header uncovered by children (children's `position.y` ≥ 40 after ELK — `layoutFlowElk` reserves header room, verify).
5. Provider mark key: DG-04's index must contain `<vendor>/<vendor>.svg` (the vendor's own logo) for every provider — if missing, fall back to `LucideByName name="cloud"`; note it.
6. `use-zone-autofit.ts`:
   ```ts
   export function useZoneAutofit(nodes: Node[], setNodes: (updater: (n: Node[]) => Node[]) => void, padding = 24, header = 40)
   ```
   On every `nodes` change where a leaf's `position` or `measured` changed (compare a hash), process zones **deepest first**: `bounds = getNodesBounds(children)` (import from `@xyflow/react`), new size = bounds + padding + header, and if `bounds.x < padding` or `bounds.y < header` shift the zone by the deficit and shift every child by the opposite amount; skip zones with `data.sizing === "manual"` or `collapsed`. Guard against loops (bail if nothing changed).
   **Check:** in the gallery, drag a leaf past its zone's right edge → zone and its parents grow on drop; console shows no update loop.
7. Collapse: verify `useFlowGroups().collapseGroup` hides children and the group shows a chip — it targets `type: "group"` nodes; if it checks the type string, that is a finding (needs a type option); work around by registering the zone under **both** `arch/zone` and `group` keys temporarily and record it.
8. `node-types.ts`: add `[ZONE_NODE_TYPE]: ZoneNode`.
9. `fixtures/zone-gallery.ts` + `#zones` route: four top-level zones (one per owner), each containing two kinds nested (e.g. customer ⊃ on-prem ⊃ subnet; saas ⊃ region), a few `arch/service` leaves; one zone collapsed; provider marks set.
   **Check:** screenshots light, dark, `org-light`, and greyscale — all four owners distinguishable in greyscale by border style + owner word.
10. `docs/findings/DG-06-zone-primitives.md`: the `FlowGroupNode` generalisation proposal (boundary axes, header slots, auto-fit hook, type-agnostic `useFlowGroups`), with evidence.
11. `typecheck:local`, `lint:local`, audit. **Check:** green / zero findings.

## Acceptance

- Step 9 screenshots incl. greyscale; step 6 drag-to-grow recorded (GIF); collapse works from the header toggle (keyboard: focus toggle, Enter).
- 3-deep nesting keeps children above parents and headers uncovered.
- No raw colours; no inline SVG patterns.

## Test / gate

Steps 6, 9, 11.

## Stop conditions

`useDirectChildCount` cannot be copied (private helper changed) → use `useStore((s) => s.parentLookup.get(id)?.size ?? 0)` from `@xyflow/react` and note it · `NodeResizer` handle classes unavailable → omit the resizer and note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-06-zone-node.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-06
title: "ZoneNode: kind × owner × provider boundary styles, header, collapse, auto-fit to children"
status: done
priority: P0
effort: M (2–3 days)
wave: 1
depends_on: [DG-03]
blocks: [DG-08, DG-10]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/nodes/zone-data.ts (new)
  - apps/diagram/src/nodes/zone-variants.ts (new — the cva)
  - apps/diagram/src/nodes/zone-node.tsx (new)
  - apps/diagram/src/nodes/use-zone-autofit.ts (new)
  - apps/diagram/src/nodes/node-types.ts (register arch/zone)
  - apps/diagram/src/fixtures/zone-gallery.ts (new)
  - apps/diagram/src/app.tsx (hash route `#zones`)
  - apps/diagram/docs/findings/DG-06-zone-primitives.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D3, §4 zones; docs/review/2026-09-26-research.md §3; apps/diagram/docs/verified-apis.md → flow
```
