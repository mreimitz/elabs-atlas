---
type: "Roadmap Item"
title: "ServiceNode (icon + card), ActorNode, DatastoreNode, QueueNode, ExternalNode, NoteNode"
description: "ServiceNode (icon + card), ActorNode, DatastoreNode, QueueNode, ExternalNode, NoteNode"
tags: ["roadmap","DG-05","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2–3 days)"
depends_on: ["DG-03","DG-04"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D5, §4, §5; apps/diagram/docs/verified-apis.md → flow, icons"
---


# DG-05 Node catalog

Read `docs/verified-apis.md` → flow and icons, then `packages/flow/src/custom-nodes/custom-nodes.stories.tsx` **in full** — copy its patterns (`FlowNodeCard` + `FlowPort` + `resolveFlowTone` + `FlowToneIndicator`, `data-flow-tone-part`, `nodrag` on controls).

## Finding

- Custom-node contract: `FlowNodeCard({ tone, emphasis, selected, className, children })` is the box (selection ring, proxied focus); `FlowPort({ type, position, port? })` the dot with `in:<port>`/`out:<port>` ids; `flowToneVariants` paints parts marked `data-flow-tone-part="mark" | "ink"`; `FlowToneIndicator({ tone, emphasis })` is the non-colour channel.
- `FlowNodeBaseData.icon` is a `ReactNode` (code-only). The app's data must be JSON-serializable (flow review §4.1): icon as a **name**.
- D5: two looks. `icon` = AWS/Azure reference-architecture style (mark 40 px on top, label under it, no box border, 128 px wide). `card` = C4 style (240 px card: eyebrow kind, title, subtitle, badge row).

## Steps

1. `arch-node-data.ts`:
   ```ts
   import type { FlowToneInput, FlowEmphasis } from "@elabs-ai/components-flow";
   export type ArchNodeKind = "service" | "actor" | "datastore" | "queue" | "external" | "note";
   export type ArchNodeVariant = "icon" | "card";
   export interface ArchNodeData extends Record<string, unknown> {
     title: string; subtitle?: string; icon?: string; badges?: string[]; variant?: ArchNodeVariant;
     tone?: FlowToneInput; emphasis?: FlowEmphasis; provider?: string; description?: string; href?: string; classes?: string[];
     text?: string; // note only
   }
   export const ARCH_NODE_TYPE = { service: "arch/service", actor: "arch/actor", datastore: "arch/datastore", queue: "arch/queue", external: "arch/external", note: "arch/note" } as const;
   export type ArchNode = Node<ArchNodeData, (typeof ARCH_NODE_TYPE)[ArchNodeKind]>;
   ```
   **Check:** `typecheck:local`.
2. `arch-mark.tsx`: `<ArchMark icon="aws/lambda" size={40} variant="brand"|"mono" />` → `parseIconName`; `lucide/*` → `LucideByName` (DG-04), else `ServiceLogo` with `decorative` (the node title names it). No icon → `LucideByName name="box"`.
3. `arch-node-variants.ts`: **one** `cva` with axes `variant: { icon, card }` and `kind: { service, actor, datastore, queue, external }` for the container; tone comes from `FlowNodeCard`, never here. Classes: `icon` → `w-32 flex-col items-center gap-1 border-0 bg-transparent shadow-none p-2 text-center`; `card` → `w-60 gap-2 p-3`; `external` → `border-dashed`; `datastore` → `rounded-b-xl` (cylinder cue); `queue` → `rounded-full` pill in `icon`, striped left rail `border-s-4 border-s-border-strong` in `card`; `actor` → `rounded-full` mark wrapper. Tokens only.
4. `service-node.tsx`:
   ```tsx
   export function ServiceNode({ data, selected }: NodeProps<ArchNode>) {
     const { tone, emphasis } = resolveFlowTone(data.tone, data.emphasis);
     const variant = data.variant ?? "icon";
     return (
       <FlowNodeCard className={archNodeVariants({ variant, kind: "service" })} data-slot="arch-service" selected={selected} tone={tone} emphasis={emphasis}>
         <FlowPort position={Position.Left} type="target" port="in" />
         <FlowPort position={Position.Right} type="source" port="out" />
         <FlowPort position={Position.Top} type="target" port="top" />
         <FlowPort position={Position.Bottom} type="source" port="bottom" />
         {variant === "icon" ? <IconLayout data={data} tone={tone} emphasis={emphasis} /> : <CardLayout data={data} tone={tone} emphasis={emphasis} />}
       </FlowNodeCard>
     );
   }
   ```
   `IconLayout`: `<ArchMark size={40} data-flow-tone-part="mark" />`, `<div className="text-caption font-medium">{title}</div>`, optional `text-meta text-muted-foreground` subtitle, badges as `Badge size="sm"` row, `FlowToneIndicator` absolutely at top-right. `CardLayout`: header row (`ArchMark size={20} variant="mono"`, eyebrow `text-eyebrow` = kind or provider, `FlowToneIndicator`), title `text-body font-medium truncate`, subtitle `text-caption text-muted-foreground`, badge row. Every text container `min-w-0`.
   **Check:** both variants render in a scratch canvas.
5. `actor-node.tsx`, `datastore-node.tsx`, `queue-node.tsx`, `external-node.tsx`: same skeleton, `kind` set, small differences from step 3; `actor` uses `lucide/user` when `icon` is missing and only left/right ports; `external` has all four ports and `border-dashed`. `note-node.tsx`: `FlowNodeCard` with `bg-surface-muted`, no ports, `text-caption` body from `data.text ?? data.title`, class `nodrag` on the text so selection works, `w-56`.
6. `node-types.ts`: `export const archNodeTypes = { [ARCH_NODE_TYPE.service]: ServiceNode, …, group: FlowGroupNode }` (DG-06 swaps `group` for `arch/zone`).
7. `fixtures/node-gallery.ts` + `#nodes` route in `app.tsx`: one canvas, a grid of every kind × variant × tone (`neutral, info, success, warning, destructive`) + one `emphasis: "featured"`, positions laid out in code (no ELK); a `selected` column. Use provider icons from DG-04 (`aws/lambda`, `org/cloud`, `snowflake/snowflake`, `lucide/database`).
   **Check:** screenshots light, dark, `org-light`; a greyscale copy of the light screenshot (any tool) where all five tones are still distinguishable by glyph.
8. Keyboard: Tab through the gallery; Enter selects. **Check:** focus ring visible on `icon` variant too (no border to hide it — `FlowNodeCard`'s proxied ring must show; if it does not, that is a finding).
9. Dev-only assertion in the gallery: `JSON.parse(JSON.stringify(node.data))` deep-equals `node.data` for every node.
10. `docs/findings/DG-05-node-primitives.md`: every primitive you wished the library had — with the file/line where you worked around it, and a proposed API (likely: a `FlowNodeCard` `variant="bare"` for the icon look, a `FlowPort` `showOn="hover"` mode, a `FlowNodeBadges` part).
11. `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`. **Check:** green / zero findings.

## Acceptance

- Step 7 screenshots (3 themes + greyscale); step 8 keyboard proof; step 9 passes; step 10 written; step 11 quoted.

## Test / gate

Steps 7–11.

## Stop conditions

`FlowNodeCard` or `FlowPort` props differ from verified-apis.md → open the source, adapt, quote · a needed token does not exist (e.g. a stripe) → note as finding and use the nearest existing token; never write a raw colour.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-05-service-and-actor-nodes.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-05
title: "ServiceNode (icon + card), ActorNode, DatastoreNode, QueueNode, ExternalNode, NoteNode"
status: done
priority: P0
effort: M (2–3 days)
wave: 1
depends_on: [DG-03, DG-04]
blocks: [DG-10]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/nodes/arch-node-data.ts (new)
  - apps/diagram/src/nodes/arch-node-variants.ts (new — the cva)
  - apps/diagram/src/nodes/arch-mark.tsx (new — icon-name → ServiceLogo | Lucide)
  - apps/diagram/src/nodes/service-node.tsx (new)
  - apps/diagram/src/nodes/actor-node.tsx (new)
  - apps/diagram/src/nodes/datastore-node.tsx (new)
  - apps/diagram/src/nodes/queue-node.tsx (new)
  - apps/diagram/src/nodes/external-node.tsx (new)
  - apps/diagram/src/nodes/note-node.tsx (new)
  - apps/diagram/src/nodes/node-types.ts (new)
  - apps/diagram/src/fixtures/node-gallery.ts (new)
  - apps/diagram/src/app.tsx (hash route `#nodes`)
  - apps/diagram/docs/findings/DG-05-node-primitives.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D5, §4, §5; apps/diagram/docs/verified-apis.md → flow, icons
```
