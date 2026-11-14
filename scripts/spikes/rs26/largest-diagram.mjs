#!/usr/bin/env node
// RS-26 study 8: counts nodes (recursing into `children`) and flows of every diagram YAML under a
// directory and prints the five largest. Usage: node largest-diagram.mjs <dir>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";

const count = (nodes) => {
  let n = 0;
  const walk = (list) => {
    for (const item of Array.isArray(list) ? list : Object.values(list ?? {})) {
      n += 1;
      if (item?.children) walk(item.children);
    }
  };
  walk(nodes);
  return n;
};
const found = [];
const scan = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== ".git") scan(path);
    } else if (/\.ya?ml$/.test(entry.name)) {
      try {
        const doc = YAML.parse(readFileSync(path, "utf8"));
        if (doc?.diagram && doc.nodes)
          found.push({
            path,
            nodes: count(doc.nodes),
            flows: Array.isArray(doc.flows)
              ? doc.flows.length
              : Object.keys(doc.flows ?? {}).length,
          });
      } catch {
        /* not a diagram */
      }
    }
  }
};
scan(process.argv[2]);
found.sort((a, b) => b.nodes + b.flows - (a.nodes + a.flows));
for (const f of found.slice(0, 5))
  console.log(`${f.nodes} nodes | ${f.flows} flows | ${f.path}`);
console.log(`${found.length} diagrams scanned`);
