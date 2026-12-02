/**
 * DG-523: the shown form of a stored title. A document title is capped at
 * 512 characters (code points) on every write since the contract set that
 * cap, but a database can hold an older, longer one (a legacy title). Such a
 * title is shown as its first 511 characters followed by "…", so it fits the
 * read contract (`maxLength: 512`) and differs from its 512-character
 * listing position (`sort_title`, `left(title, 512)`) only in its last
 * character. The stored title is never changed by reading it: shortening
 * happens only on the way out, and a rename that sends the shown form back
 * keeps the stored title (`keepsStoredTitle`).
 *
 * Pure: no I/O, no imports.
 */

/** Characters (code points) a shown title holds at most. */
export const SHOWN_TITLE_LIMIT = 512;

/** The marker that ends a shortened title. */
export const SHOWN_TITLE_MARKER = "…";

/** The keys whose string value is a document title in a read model. */
const TITLE_KEYS = new Set(["title", "submittedTitle"]);

/**
 * `title` itself when it holds at most 512 characters, else its first 511
 * characters and "…". Characters are code points, as PostgreSQL's left()
 * and the contract's maxLength count them; a non-string passes unchanged.
 */
export function shownTitle(title) {
  if (typeof title !== "string" || title.length <= SHOWN_TITLE_LIMIT)
    return title;
  const points = [...title];
  if (points.length <= SHOWN_TITLE_LIMIT) return title;
  return points.slice(0, SHOWN_TITLE_LIMIT - 1).join("") + SHOWN_TITLE_MARKER;
}

/**
 * A copy of plain JSON data with every `title` and `submittedTitle` string
 * in its shown form, or null when none needed shortening (or the data is
 * not a finite tree a read model could be). Used by the projections only
 * after the data failed validation as it was.
 */
export function withShownTitles(value) {
  let changed = false;
  function walk(v, depth) {
    if (depth > 48) throw new RangeError("depth");
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v && typeof v === "object") {
      const out = {};
      for (const key of Object.keys(v)) {
        const x = v[key];
        if (TITLE_KEYS.has(key) && typeof x === "string") {
          const shown = shownTitle(x);
          if (shown !== x) changed = true;
          out[key] = shown;
        } else out[key] = walk(x, depth + 1);
      }
      return out;
    }
    return v;
  }
  try {
    const out = walk(value, 0);
    return changed ? out : null;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

/**
 * True when a requested title is the shown form of the stored one and not
 * the stored title itself: a client echoing back what it was shown. The
 * rename then keeps the stored title, so no write persists the shortened
 * form by accident.
 */
export function keepsStoredTitle(requested, stored) {
  return (
    typeof stored === "string" &&
    requested !== stored &&
    requested === shownTitle(stored)
  );
}
