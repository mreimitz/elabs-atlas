/** Shares of one period and their cumulative boundaries, all on a 0–1 scale. */
export function stackShares(amounts) {
  if (amounts.some((amount) => amount < 0)) return { kind: "negative" };
  const largest = Math.max(0, ...amounts);
  if (largest === 0) return null;
  // Scale before summing so even a total above Number.MAX_VALUE has shares.
  const scaled = amounts.map((amount) => amount / largest);
  const total = scaled.reduce((sum, amount) => sum + amount, 0);
  const shares = scaled.map((amount) => amount / total);
  let cumulative = 0;
  const edges = [0, ...scaled.map((amount) => (cumulative += amount) / total)];
  return { kind: "shares", shares, edges };
}
