/** Atomic, span-scoped writes for the Story design's presentation settings. */
import { readAt, removeEntry, setScalar } from "./design-splice.mjs";
import { STAGE_ROLES, STAGE_TRANSITIONS } from "./story-stage.mjs";

const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => {
  if (a === b || (a == null && b == null)) return true;
  if (!record(a) || !record(b)) return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
};
const fail = (reason, detail) => ({ ok: false, reason, detail });
const role = (value) => STAGE_ROLES.includes(value);

function validBackground(value) {
  if (!record(value)) return false;
  const keys = Object.keys(value);
  if (value.kind === "colour")
    return (
      role(value.colour) &&
      keys.every((key) => ["kind", "colour"].includes(key))
    );
  if (value.kind === "gradient")
    return (
      role(value.from) &&
      role(value.to) &&
      (value.angle === undefined ||
        (Number.isFinite(value.angle) &&
          value.angle >= 0 &&
          value.angle <= 360)) &&
      keys.every((key) => ["kind", "from", "to", "angle"].includes(key))
    );
  return (
    value.kind === "image" &&
    typeof value.artwork === "string" &&
    value.artwork.length > 0 &&
    (value.colour === undefined || role(value.colour)) &&
    keys.every((key) => ["kind", "artwork", "colour"].includes(key))
  );
}

/** Change only the background: the transition and all unrelated text remain untouched. */
export function setStageBackground(text, { background, read }) {
  if (!validBackground(background))
    return fail("invalid", "Invalid stage background.");
  const current = readAt(text, ["stage", "background"]);
  if (!current.ok) return current;
  if (!same(current.value, read))
    return fail("changed", "The background changed in Source.");
  if (same(current.value, background))
    return { ok: true, text, span: { from: 0, to: 0 } };
  if (current.value != null && !record(current.value))
    return fail("source-only", "The background is not a mapping.");
  if (background.kind === "image") {
    const piece = readAt(text, ["artwork", background.artwork]);
    if (!piece.ok || !record(piece.value))
      return fail("invalid", "Choose artwork this Story design contains.");
  }
  let next = text;
  // Keep the kind key in place while removing obsolete fields; comments around it survive.
  for (const key of Object.keys(current.value ?? {})) {
    if (Object.hasOwn(background, key)) continue;
    const result = removeEntry(next, {
      path: ["stage", "background", key],
      read: current.value[key],
    });
    if (!result.ok) return result;
    next = result.text;
  }
  for (const [key, value] of Object.entries(background)) {
    const path = ["stage", "background", key];
    const snapshot = readAt(next, path);
    if (!snapshot.ok) return snapshot;
    const result = setScalar(next, { path, value, read: snapshot.value });
    if (!result.ok) return result;
    next = result.text;
  }
  let from = 0;
  while (from < text.length && from < next.length && text[from] === next[from])
    from++;
  let end = 0;
  while (
    end < text.length - from &&
    end < next.length - from &&
    text[text.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  return { ok: true, text: next, span: { from, to: next.length - end } };
}

export function setStageTransition(text, { transition, read }) {
  if (!STAGE_TRANSITIONS.includes(transition))
    return fail("invalid", "Unknown slide transition.");
  return setScalar(text, {
    path: ["stage", "transition"],
    value: transition,
    read,
  });
}
