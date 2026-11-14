import { FlowNodeCard, resolveFlowTone, type NodeProps } from "../compat/flow";
import type { ArchNode } from "./arch-node-data";
import { archNodeClass } from "./arch-node-variants";
import { ArchNodeLayout, ArchPorts } from "./service-node";

/** `arch/queue` — a queue, topic or stream: a pill in the `icon` look, a left rail on the `card`. */
export function QueueNode({
  data,
  selected,
  isConnectable,
}: NodeProps<ArchNode>) {
  const { tone, emphasis } = resolveFlowTone(data.tone, data.emphasis);
  const variant = data.variant ?? "icon";
  return (
    <FlowNodeCard
      className={archNodeClass({ variant, kind: "queue" }, data)}
      data-slot="arch-queue"
      data-focal={data.focal ? "" : undefined}
      emphasis={emphasis}
      selected={selected}
      tone={tone}
    >
      <ArchPorts isConnectable={isConnectable} />
      <ArchNodeLayout
        data={data}
        emphasis={emphasis}
        kind="queue"
        tone={tone}
        variant={variant}
      />
    </FlowNodeCard>
  );
}
