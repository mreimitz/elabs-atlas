// SessionStart: keep `.local/evidence/` a scratch area. Agents write screenshots, logs and
// probe scripts there to check their own work; anything worth keeping is copied into
// docs/findings/ (append-only evidence). Files not modified for MAX_AGE_DAYS are
// deleted, then directories left empty. Symbolic links are removed as links and never
// followed, so nothing outside `.local/evidence/` is touched.
// Silent and never blocks: SessionStart output would be injected into every session.
import fs from "node:fs";
import path from "node:path";

const MAX_AGE_DAYS = Number(process.env.ATLAS_EVIDENCE_MAX_AGE_DAYS ?? 7);
const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const dir = path.join(root, ".local/evidence");
const cutoff = Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

/** Prunes `current`; returns true when it is empty afterwards. */
function prune(current) {
  let entries;
  try {
    entries = fs.readdirSync(current, { withFileTypes: true });
  } catch {
    return false;
  }
  let empty = true;
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    try {
      if (entry.isDirectory()) {
        if (prune(full)) fs.rmdirSync(full);
        else empty = false;
      } else if (fs.lstatSync(full).mtimeMs < cutoff) {
        fs.unlinkSync(full);
      } else {
        empty = false;
      }
    } catch {
      empty = false;
    }
  }
  return empty;
}

if (Number.isFinite(MAX_AGE_DAYS) && MAX_AGE_DAYS >= 0) {
  try {
    if (fs.lstatSync(dir).isDirectory()) prune(dir);
  } catch {
    // no .local/evidence/ yet
  }
}
process.exit(0);
