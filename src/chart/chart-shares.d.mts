export function stackShares(
  amounts: readonly number[],
):
  | { kind: "negative" }
  | null
  | { kind: "shares"; shares: number[]; edges: number[] };
