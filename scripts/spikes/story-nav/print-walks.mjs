/**
 * RS-26 study 2 spike: prints every scripted walk under both models as Markdown tables (the
 * evidence copied into the study note). Run: node scripts/spikes/story-nav/print-walks.mjs
 */
import { createNavigator } from "./navigation.mjs";
import { WALKS, compileFixture, runWalk } from "./walks.mjs";

for (const [name, walk] of Object.entries(WALKS)) {
  const m = compileFixture(walk.story);
  for (const model of ["stack", "derived"]) {
    const rows = runWalk(createNavigator(m, { model }), walk.steps);
    const misses = rows.filter((r) => !r.ok).map((r) => r.n);
    console.log(
      `\n### ${name}, model ${model}: ${rows.length - misses.length}/${rows.length} steps reach the expected scene${misses.length ? ` (first miss at step ${misses[0]})` : ""}\n`,
    );
    if (model === "derived" && !misses.length) continue;
    console.log(
      "| # | Operation | Control label | Scene reached | Expected | Return stack after (origins) |",
    );
    console.log("| --- | --- | --- | --- | --- | --- |");
    for (const r of rows) {
      const beat = r.beat ? ` (beat ${r.beat})` : "";
      const restore = r.error
        ? ` · refused: ${r.error}`
        : r.restore
          ? ` · restores ${JSON.stringify(r.restore)}`
          : "";
      console.log(
        `| ${r.n} | ${r.op} | ${r.label ?? ""} | \`${r.node}\`${beat}${restore} | ${r.ok ? "same" : `**${r.expected}**`} | ${r.stack.length ? r.stack.map((k) => `\`${k}\``).join(" › ") : "empty"} |`,
      );
    }
  }
}
