/**
 * Both texts of a comparison, rebuilt from the server's exact YAML difference.
 *
 * The server writes a changed file as one standard whole-file unified hunk with
 * missing-final-newline markers (docs/managed-storage.md): unchanged lines as context, changed
 * lines removed then added (DG-362; an earlier server replaced every line, which reads the same
 * way). Every line of both texts is in it, so both come back byte for byte. Anything else (several hunks, a hunk that starts past the first line, counts that do
 * not match its lines) is refused with `null`: the lines it leaves out are unknown, never
 * guessed.
 */
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const NO_NEWLINE = "\\ No newline at end of file";

/** Which texts a hunk line belongs to: 0 is before, 1 is after. */
const SIDES: Record<string, readonly (0 | 1)[]> = {
  " ": [0, 1],
  "-": [0],
  "+": [1],
};

export function exactDiffTexts(
  diff: string,
): { before: string; after: string } | null {
  const lines = diff.split("\n");
  if (lines.pop() !== "") return null;
  const hunk = HUNK.exec(lines[2] ?? "");
  if (!lines[0]?.startsWith("--- ") || !lines[1]?.startsWith("+++ ") || !hunk)
    return null;
  const counts = [Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)] as const;
  const starts = [Number(hunk[1]), Number(hunk[3])] as const;
  if (starts[0] !== (counts[0] ? 1 : 0) || starts[1] !== (counts[1] ? 1 : 0))
    return null;

  const texts: [string[], string[]] = [[], []];
  const ended = [false, false];
  let previous: readonly (0 | 1)[] = [];
  for (const line of lines.slice(3)) {
    if (line === NO_NEWLINE) {
      if (previous.length === 0) return null;
      for (const side of previous) ended[side] = true;
      previous = [];
      continue;
    }
    const into = SIDES[line.charAt(0)];
    if (!into || into.some((side) => ended[side])) return null;
    for (const side of into) texts[side].push(line.slice(1));
    previous = into;
  }
  if (texts[0].length !== counts[0] || texts[1].length !== counts[1])
    return null;
  const join = (side: 0 | 1) => {
    const text = texts[side].map((line) => `${line}\n`).join("");
    return ended[side] ? text.slice(0, -1) : text;
  };
  return { before: join(0), after: join(1) };
}
