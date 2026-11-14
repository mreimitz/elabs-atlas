import type { SpliceResult } from "./design-splice.mjs";
export function setWaitingScreen(
  text: string,
  op: { source: string; read: unknown },
): SpliceResult;
export function removeWaitingScreen(
  text: string,
  op: { read: unknown },
): SpliceResult;
