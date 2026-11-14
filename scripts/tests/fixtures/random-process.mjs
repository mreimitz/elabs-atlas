// DG-94 P2 — deterministic random process files for scripts/tests/swimlane-layout.test.mjs.

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A random but valid process: `n` steps over `lanes` lanes, a forward chain with random forward
 * skips and labelled decision branches, `loops` back edges, `selfLoops` self loops and `notes`
 * annotations.
 */
export function randomProcess(
  seed,
  n,
  { loops = 0, notes = 0, lanes = 3, selfLoops = 0 } = {},
) {
  const r = rng(seed);
  const laneIds = Array.from({ length: lanes }, (_, i) => `l${i}`);
  const types = [
    "task",
    "task",
    "task",
    "decision",
    "gateway",
    "event",
    "document",
    "data",
    "subprocess",
  ];
  const titles = [
    "Check the order",
    "Payment received from the customer bank",
    "Ship",
    "Is it approved?",
    "Collect the signed approval documents",
    "Notify",
    "Archive the record",
  ];
  let y = `diagram: "2"\nkind: process\nlanes:\n${laneIds.map((l) => `  - { id: ${l} }`).join("\n")}\nsteps:\n`;
  const kinds = [];
  for (let i = 0; i < n; i++) {
    const type =
      i === 0
        ? "start"
        : i === n - 1
          ? "end"
          : types[Math.floor(r() * types.length)];
    kinds.push(type);
    const title =
      type === "gateway" && r() < 0.5
        ? ""
        : `, title: "${titles[Math.floor(r() * titles.length)]} ${i}"`;
    y += `  - { id: s${i}, type: ${type}${title}, lane: ${laneIds[Math.floor(r() * lanes)]} }\n`;
  }
  for (let k = 0; k < notes; k++) {
    const at = 1 + Math.floor(r() * (n - 2));
    y += `  - { id: note${k}, type: annotation, title: "Note ${k} about this step", at: s${at} }\n`;
  }
  const next = [];
  for (let i = 0; i + 1 < n; i++) {
    if (kinds[i] === "end") continue;
    if (kinds[i] === "decision") {
      next.push(`  - s${i} -> s${i + 1}: Yes`);
      const skip = Math.min(n - 1, i + 2 + Math.floor(r() * 3));
      next.push(`  - s${i} -> s${skip}: No`);
    } else {
      next.push(`  - s${i} -> s${i + 1}`);
      if (r() < 0.15 && i + 3 < n) next.push(`  - s${i} -> s${i + 3}`);
    }
  }
  for (let k = 0; k < loops; k++) {
    const from = 2 + Math.floor(r() * (n - 3));
    const to = 1 + Math.floor(r() * (from - 1));
    if (kinds[from] !== "end")
      next.push(
        `  - { id: loop${k}, from: s${from}, to: s${to}, label: retry ${k} }`,
      );
  }
  for (let k = 0; k < selfLoops; k++) {
    const at = 1 + Math.floor(r() * (n - 2));
    if (kinds[at] !== "end")
      next.push(`  - { id: self${k}, from: s${at}, to: s${at}, label: again }`);
  }
  return `${y}next:\n${next.join("\n")}\n`;
}
