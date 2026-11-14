/**
 * DG-95 E5 — the web fonts an ERD's text is measured in, loaded before it is measured.
 *
 * The ERD family fits every title, name, type and label to the width the browser measures
 * (`probeErdMeasure`, erd-measure.ts). A face the page has not used yet is only requested when
 * text first needs it, and the probe measures at once, so a first layout on a freshly opened
 * page (the published viewer) could measure a fallback face. Faces are split by
 * `unicode-range` (Latin, Latin Extended, …), so which ones the text needs depends on its
 * characters: `zamówienia_łączne` needs Latin Extended, `orders` does not.
 *
 * `primeErdFonts` takes the very strings the layout will measure, per text role, renders them
 * offscreen in each role's classes through the probe's own host (`mountProbe`), reads each role's
 * computed font and asks `document.fonts.load(font, strings)` for exactly the faces those
 * strings need. It waits for them at most `PRIME_TIMEOUT_MS` (a stalled or offline face never
 * holds the layout); faces that arrive later resolve `late`, and the pane lays the ERD out once
 * more then. A string set already primed under the same theme and density resolves at once
 * (a view-mode switch neither reflows nor waits again). No DOM (Node): nothing to wait for.
 *
 * Run as the ERD family's `prepare` by `layoutWithFamily` / `relayoutWithFamily`, so every
 * surface that lays an ERD out (canvas, live view, drill-down, preview, published viewer) gets it.
 */
import { mountProbe } from "../measure-probe";
import { ERD_TEXT_CLASS, type ErdTextRole } from "./erd-measure";

/** The longest the layout waits for the faces its text needs. */
export const PRIME_TIMEOUT_MS = 1500;

/** The strings the layout measures, per role. */
export type ErdTexts = ReadonlyMap<ErdTextRole, ReadonlySet<string>>;

/** What priming leaves to do: `late` resolves when faces that missed the timeout have loaded. */
export interface PrimeOutcome {
  late?: Promise<void>;
}

/** The browser seams, injectable for tests. */
export interface PrimeEnv {
  /** Theme and density: part of the memo key (a theme may bring its own faces). */
  context(): string;
  /** The computed CSS `font` of each role's classes with its text laid out; `null`: no DOM. */
  fonts(
    lines: ReadonlyArray<{ className: string; text: string }>,
  ): string[] | null;
  /** `document.fonts.load`: the faces `font` needs for `text`, loaded. */
  load(font: string, text: string): Promise<unknown>;
  timeoutMs: number;
}

function browserEnv(): PrimeEnv | null {
  if (typeof document === "undefined" || !document.body || !document.fonts)
    return null;
  return {
    context: () =>
      [
        document.documentElement.getAttribute("data-theme"),
        document.documentElement.getAttribute("data-density"),
      ].join("|"),
    fonts: (lines) => {
      const host = mountProbe(document, {
        className: "flex",
        children: lines.map((line) => ({
          className: `whitespace-pre ${line.className}`,
          children: [line.text],
        })),
      });
      try {
        const spans = [...(host.firstElementChild?.children ?? [])];
        return spans.map((span) => {
          const style = getComputedStyle(span);
          return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        });
      } finally {
        host.remove();
      }
    },
    load: (font, text) => document.fonts.load(font, text),
    timeoutMs: PRIME_TIMEOUT_MS,
  };
}

/** How many string sets stay memoised: enough for theme, density and view-mode switches. */
export const PRIMED_LIMIT = 8;

/**
 * Primed string sets by theme, density and strings: settled, or the faces still on their way.
 * Least recently used first (Map order); bounded by `PRIMED_LIMIT`, so edits that change a name
 * do not accumulate entries for the life of the page.
 */
const primed = new Map<string, Promise<void> | true>();

function remember(key: string, value: Promise<void> | true): void {
  primed.delete(key);
  primed.set(key, value);
  while (primed.size > PRIMED_LIMIT) {
    const oldest = primed.keys().next().value;
    if (oldest === undefined) break;
    primed.delete(oldest);
  }
}

/** The memoised entries (tests). */
export function primedCount(): number {
  return primed.size;
}

/** Forget every primed set (tests). */
export function resetErdFontPriming(): void {
  primed.clear();
}

/**
 * Loads the faces `texts` need in each role's classes; resolves once they have loaded or after
 * the timeout, whichever comes first (see the file header).
 */
export async function primeErdFonts(
  texts: ErdTexts,
  env: PrimeEnv | null = browserEnv(),
): Promise<PrimeOutcome> {
  if (!env) return {};
  // One line per measured class list: roles drawn alike (`name` and `meta`) share theirs.
  const byClass = new Map<string, Set<string>>();
  for (const [role, strings] of texts) {
    const className = ERD_TEXT_CLASS[role];
    const set = byClass.get(className) ?? new Set<string>();
    for (const s of strings) set.add(s);
    byClass.set(className, set);
  }
  const lines = [...byClass]
    .filter(([, strings]) => strings.size > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([className, strings]) => ({
      className,
      text: [...strings].sort().join(" "),
    }));
  if (lines.length === 0) return {};
  const key = [
    env.context(),
    ...lines.map((l) => `${l.className}\u0000${l.text}`),
  ].join("\u0001");
  const known = primed.get(key);
  if (known !== undefined) remember(key, known); // most recently used
  if (known === true) return {};
  let pending = known;
  if (!pending) {
    const fonts = env.fonts(lines);
    if (!fonts) return {};
    pending = Promise.all(
      lines.map((line, k) =>
        env.load(fonts[k]!, line.text).catch(() => undefined),
      ),
    ).then(() => {
      // Evicted while loading: do not bring it back.
      if (primed.has(key)) primed.set(key, true);
    });
    remember(key, pending);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), env.timeoutMs);
  });
  const first = await Promise.race([pending.then(() => "loaded"), timedOut]);
  clearTimeout(timer);
  return first === "timeout" ? { late: pending } : {};
}
