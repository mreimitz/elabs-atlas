/**
 * Callout pins are lettered a, b, c… so they never read as step markers (solid green numbers).
 * Past z the letters continue spreadsheet style: aa, ab… A step has a handful of callouts, so
 * this only guards against a malformed index.
 */
export function calloutLetter(index: number): string {
  let n = Math.max(0, Math.floor(index)) + 1;
  let out = "";
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}
