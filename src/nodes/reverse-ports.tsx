import { FlowPort, Position } from "../compat/flow";
import { useConnectedPorts } from "./port-visibility";

/** Layout-owned return ports; ordinary authoring continues to use the existing ports. */
export function ReversePorts({ vertical = true }: { vertical?: boolean }) {
  const connected = useConnectedPorts();
  const ports = [
    {
      port: "reverse-in",
      position: Position.Left,
      type: "source" as const,
      id: "out:reverse-in",
    },
    {
      port: "reverse-out",
      position: Position.Right,
      type: "target" as const,
      id: "in:reverse-out",
    },
    ...(vertical
      ? [
          {
            port: "reverse-top",
            position: Position.Top,
            type: "source" as const,
            id: "out:reverse-top",
          },
          {
            port: "reverse-bottom",
            position: Position.Bottom,
            type: "target" as const,
            id: "in:reverse-bottom",
          },
        ]
      : []),
  ];
  return (
    <>
      {ports.map(({ id, ...port }) => (
        <FlowPort
          key={id}
          {...port}
          isConnectable={false}
          className={
            connected.has(id) ? undefined : "pointer-events-none opacity-0"
          }
        />
      ))}
    </>
  );
}
