import type { CSSProperties, ReactNode } from "react";
import { cn } from "@elabs-ai/components-ui";
import type { ErdRect, ErdText } from "../../spec/flow-spec/erd-layout";
import { local } from "../marketecture/marketecture-data";

export type Origin = { x: number; y: number };

/**
 * One line of fitted text in its box: exactly as the layout gave it, never wrapped or
 * re-measured, clipped to the box so a measurement miss cannot spill out of a card.
 */
export function Line({
  text,
  origin,
  className,
  align = "start",
  slot,
  children,
}: {
  text: ErdText;
  origin: Origin;
  className?: string;
  align?: "start" | "center" | "end";
  slot: string;
  children?: ReactNode;
}) {
  const style: CSSProperties = {
    ...local(text.box, origin),
    fontSize: text.fontSize,
    lineHeight: `${text.box.height}px`,
    textAlign:
      align === "end" ? "right" : align === "center" ? "center" : "left",
  };
  return (
    <div
      data-slot={slot}
      className={cn("absolute overflow-hidden whitespace-nowrap", className)}
      style={style}
    >
      {children ?? text.text}
    </div>
  );
}

/** A glyph centred in its box. */
export function Glyph({
  box,
  origin,
  slot,
  children,
}: {
  box: ErdRect;
  origin: Origin;
  slot: string;
  children: ReactNode;
}) {
  return (
    <span
      data-slot={slot}
      className="absolute flex items-center justify-center"
      style={local(box, origin)}
    >
      {children}
    </span>
  );
}
