/**
 * A port stays hidden until it can be used (DG-242: connected or not): while its node is under the
 * pointer (hovered, dragged, or where a connection being drawn may end) or has keyboard
 * focus, and while it is the start or end of that connection (maintainer ruling
 * 2026-09-27: four dots on every node are noise in a static diagram).
 *
 * Keyed on React Flow's own handle classes: `connectionindicator` is set only while the
 * port can start or end a connection, so view mode and presentation (nothing connectable —
 * view-mode direction (maintainer 2026-09-27), `panes/canvas-pane.tsx`
 * `NOT_CONNECTABLE_PROPS`/`PRESENTING_PROPS`) show no dot on hover, and a connection drag in
 * edit mode shows only the ports it may end on.
 * `opacity-0`, never `hidden`: React Flow measures every handle's box when the node mounts,
 * and a port with no box could not take an edge drawn to it later. The node is matched as
 * `[data-id]` (React Flow's node wrapper), not `.react-flow__node`: an arbitrary variant
 * reads `_` as a space, and the escaped `\_` does not survive a JS string (as in `FlowNode`).
 *
 * P4: library gap — `FlowPort` has no `showOn` mode (harvest inventory H-71,
 * docs/findings/DG-05-node-primitives.md §3); this is that mode, done from outside.
 */
export const IDLE_PORT_CLASS =
  "opacity-0 [[data-id]:hover_&.connectionindicator]:opacity-100 [[data-id]:focus-visible_&.connectionindicator]:opacity-100 [&.connectingfrom]:opacity-100 [&.connectingto]:opacity-100";

/** No port lights for a flow: see `useConnectedPorts`. */
const NONE: ReadonlySet<string> = new Set();

/**
 * The ports of this node that stay lit because a flow is attached to them: none (DG-242, owner
 * decision 2026-10-25). A flow draws its own small open circle where it leaves and an arrowhead
 * where it arrives (`edges/flow-source-dot.tsx`, `flowEndMarks` in `edges/edge-style.ts`), so a
 * port dot at either end would put a second circle on the leaving end and one on the arriving
 * end, where the look has none. Before DG-242 every port a drawn flow named was lit, so both
 * ends of every flow showed a dot (`o──▶o`). A port still shows while it can be used
 * (`IDLE_PORT_CLASS`). The hook keeps its name and set shape so the node components that ask it
 * stay unchanged.
 */
export function useConnectedPorts(): ReadonlySet<string> {
  return NONE;
}
