#!/usr/bin/env node
// Read-only: list Atlas roadmap items that are ready to work on.
// The OKF planning bundle is the ledger. An item is
//   done        when it lives under planning/Roadmap/completed/,
//   in progress when its status is "active",
//   parked      when its status is "blocked" (a next-wp review failed three fix rounds),
//   ready       when it is open and every depends_on item is done.
// Order follows the "Ordered delivery" table in planning/Roadmap/plans/current.md,
// then the DG number. Every release is listed by default (owner decision 2027-01-01:
// the ordered delivery covers every open item, and most carry no release); --release
// narrows the list, and items outside the selected release are then skipped.
//   node .claude/skills/next-wp/scripts/ready.mjs [--release all|internal-v1|v2] [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const roadmap = path.join(repo, "planning", "Roadmap");
const args = process.argv.slice(2);
const json = args.includes("--json");
const releaseArg = args[args.indexOf("--release") + 1];
const release = args.includes("--release") ? releaseArg : "all";

function frontmatter(file) {
  const text = fs.readFileSync(file, "utf8");
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  const meta = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.+)$/);
    if (kv) meta[kv[1]] = JSON.parse(kv[2]);
  }
  return meta;
}

function items(dir, completed) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^DG-\d+-/.test(name))
    .map((name) => {
      const meta = frontmatter(path.join(dir, name, "item.md"));
      return {
        tag: name.match(/^DG-\d+/)[0],
        dir: path.relative(repo, path.join(dir, name)),
        title: meta.title,
        status: meta.status,
        release: meta.release ?? "unscheduled",
        milestone: meta.milestone ?? "",
        depends_on: meta.depends_on ?? [],
        completed,
      };
    });
}

const all = [
  ...items(roadmap, false),
  ...items(path.join(roadmap, "completed"), true),
];
const byTag = new Map(all.map((item) => [item.tag, item]));

const order = new Map();
const current = path.join(roadmap, "plans", "current.md");
if (fs.existsSync(current)) {
  const section =
    fs.readFileSync(current, "utf8").split("## Ordered delivery")[1] ?? "";
  let rank = 0;
  for (const [tag] of section.matchAll(/DG-\d+/g))
    if (!order.has(tag)) order.set(tag, rank++);
}
const rankOf = (item) =>
  order.get(item.tag) ?? 1000 + Number(item.tag.slice(3));

const open = all
  .filter((item) => !item.completed)
  .filter((item) => release === "all" || item.release === release)
  .sort((a, b) => rankOf(a) - rankOf(b));

const unmet = (item) =>
  item.depends_on.filter((dep) => !byTag.get(dep)?.completed);
const result = {
  release,
  inProgress: open
    .filter((item) => item.status === "active")
    .map((item) => ({ ...item, unmet: unmet(item) })),
  ready: open.filter(
    (item) => item.status === "planned" && !unmet(item).length,
  ),
  parked: open.filter((item) => item.status === "blocked"),
  blocked: open
    .filter(
      (item) =>
        !["active", "blocked"].includes(item.status) && unmet(item).length,
    )
    .map((item) => ({ ...item, unmet: unmet(item) })),
};

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const line = (item) =>
    `  ${item.tag} [${item.milestone || "-"}] ${item.title}` +
    (item.unmet?.length ? `  (waits on ${item.unmet.join(", ")})` : "");
  console.log(`Release: ${release}`);
  for (const [label, list] of [
    ["In progress", result.inProgress],
    ["Ready (all dependencies done)", result.ready],
    ["Parked (blocker in the item's log.md)", result.parked],
    ["Blocked by dependencies", result.blocked],
  ]) {
    console.log(`\n${label}: ${list.length}`);
    for (const item of list) console.log(line(item));
  }
}
