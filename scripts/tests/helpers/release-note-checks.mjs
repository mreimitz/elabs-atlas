/**
 * The release history's order, shape and wording rules (Settings → About Atlas), as asserts:
 * the core's entries and (DG-460) the entries an organization pack adds are held to the same
 * ones. `notes` is a merged `RELEASE_NOTES`; `releaseTime` reads a release name's time
 * (src/settings/release-notes.ts).
 */
import assert from "node:assert/strict";

export function assertReleaseNotes(notes, releaseTime) {
  assert.ok(notes.length > 0);
  const versions = notes.flatMap((note) =>
    note.version ? [note.version] : [],
  );
  assert.equal(
    new Set(versions).size,
    versions.length,
    "one entry per release",
  );
  notes.forEach((note, index) => {
    const where = note.version ?? `entry ${index}`;
    assert.match(note.date, /^\d{4}-\d{2}-\d{2}$/, where);
    assert.equal(
      new Date(`${note.date}T00:00:00Z`).toISOString().slice(0, 10),
      note.date,
      where,
    );
    // Only the newest entry may wait for its release name.
    if (index > 0) assert.ok(note.version, `${where}: no release name`);
    if (note.version && note.version !== "1.0.0") {
      const at = releaseTime(note.version);
      assert.ok(at, `${where}: not a release name`);
      assert.equal(at.toISOString().slice(0, 10), note.date, where);
    }
    const next = notes[index + 1];
    // An entry without a release name (only the first) is the next release, whatever its date.
    if (next && note.version) {
      assert.ok(note.date >= next.date, `${where}: out of order`);
      const [a, b] = [releaseTime(note.version), releaseTime(next.version)];
      if (a && b) assert.ok(a > b, `${where}: out of order`);
    }
    assert.ok(note.title.trim(), where);
    assert.ok(note.changes.length > 0, `${where}: no changes`);
    for (const change of note.changes)
      assert.ok(["new", "improved", "fixed"].includes(change.type), where);
    const texts = [
      note.title,
      note.summary ?? "",
      note.important?.title ?? "",
      note.important?.detail ?? "",
      ...note.changes.map((change) => change.text),
    ];
    for (const text of texts) {
      // No work-item codes, file names, commands or code: plain language only.
      assert.doesNotMatch(text, /\b(?:DG|RS|DC|WP|PR|ADR)-?\d+|#\d+/, where);
      assert.doesNotMatch(
        text,
        /\b[\w-]+\.(?:ts|tsx|mjs|js|md|sh|ya?ml)\b/,
        where,
      );
      assert.doesNotMatch(text, /`|\bpnpm\b|\bgit\b/, where);
    }
    // DG-309: the fixed feedback names real submissions, each once.
    const fixed = note.fixedFeedback ?? [];
    assert.ok(fixed.length <= 1000, where);
    assert.equal(
      new Set(fixed.map((item) => item.feedbackId)).size,
      fixed.length,
      `${where}: a submission fixed twice`,
    );
    for (const item of fixed) {
      assert.match(
        item.feedbackId,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        where,
      );
      if (item.issue !== undefined)
        assert.ok(Number.isSafeInteger(item.issue) && item.issue > 0, where);
      assert.ok(["bug", "feature"].includes(item.kind), where);
      assert.ok(
        item.title.trim() &&
          item.title.length <= 200 &&
          !/[\r\n]/.test(item.title),
        `${where}: fixed feedback title`,
      );
    }
  });
  // A submission is fixed in one release only.
  const all = notes.flatMap((note) =>
    (note.fixedFeedback ?? []).map((item) => item.feedbackId),
  );
  assert.equal(new Set(all).size, all.length, "a submission in two releases");
}
