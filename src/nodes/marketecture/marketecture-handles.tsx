import { Handle, Position } from "../../compat/flow";

/**
 * React Flow places an edge only between two handles (its `getEdgePosition`, error #008), even
 * though `mk/arrow` draws from its own route. These are those anchors: zero-size, invisible and
 * not connectable. The ids are `MK_PORTS`' names (`out`, `in`).
 */
const HIDDEN =
  "!h-0 !w-0 !min-w-0 !min-h-0 !border-0 !bg-transparent opacity-0";

export function MarketectureHandles() {
  return (
    <>
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        isConnectable={false}
        className={HIDDEN}
      />
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        isConnectable={false}
        className={HIDDEN}
      />
    </>
  );
}
