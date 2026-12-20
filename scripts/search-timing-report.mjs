/**
 * DG-624: the pure part of the search timing (scripts/search-timing.mjs):
 * its settings from the environment, and the tables of where the rest of a
 * search goes, per step of the service's program work (`stepTable`, from
 * the service's `searchSteps`, read-services.mjs) and per statement on the
 * search's own connection (`statementTable`, from the script's statement
 * log), each with its median and p95 over the timed rounds. The script
 * prints them and writes them into its JSON report (`ATLAS_TIMING_JSON`).
 * Nothing here touches a database, so a unit test reads it
 * (scripts/tests/search-timing-report.test.mjs).
 */

/**
 * The timing's settings. Profiling (the per-step and per-statement tables)
 * and the JSON report are off unless asked for. The load limit is 4: this
 * machine idles at 2.87 to 3.0 (DG-601's night runs of 2026-12-20), and the
 * timing's own database and process add about one, so DG-601's 3 would
 * almost never let a run judge a target.
 */
export function timingSettings(env) {
  return {
    profile: env.ATLAS_TIMING_PROFILE === "1",
    json: env.ATLAS_TIMING_JSON ? env.ATLAS_TIMING_JSON : null,
    loadLimit: Number(env.ATLAS_TIMING_LOAD_LIMIT ?? 4),
  };
}

/** The `q` quantile of ascending `sorted` (the nearest rank). */
export function quantile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

/** The median and p95 of `values`, in any order, rounded to 0.001 ms. */
export function spread(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const ms = (v) => Math.round(v * 1000) / 1000;
  return {
    median: ms(quantile(sorted, 0.5)),
    p95: ms(quantile(sorted, 0.95)),
  };
}

/**
 * One timed round's steps, as the service's `searchSteps(step, ms)` tells
 * them. `excluded()` answers the time, so far in the round, of the legs the
 * timing leaves out of the rest (the case's ladder and evidence, and the
 * service's own bounded legs over the 25 documents); each step's `net` is
 * its time without the excluded time that fell in it.
 */
export function stepRound(excluded) {
  const steps = [];
  let before = 0;
  return {
    steps,
    mark(step, ms) {
      const now = excluded();
      steps.push({ step, ms, net: ms - (now - before) });
      before = now;
    },
  };
}

/**
 * The per-step table of a case: each step in the order the service marks
 * it, with the median and p95 of its whole time (`ms`) and of its time
 * outside the excluded legs (`net`) over the rounds that marked it.
 */
export function stepTable(rounds) {
  const order = [];
  const byStep = new Map();
  for (const steps of rounds)
    for (const [index, { step, ms, net }] of steps.entries()) {
      if (!byStep.has(step)) {
        // A step some rounds skip (the evidence of a page without hits)
        // takes its place in the order the service marks steps: before the
        // next step of this round already in the table, else at the end.
        const next = steps
          .slice(index + 1)
          .find((later) => byStep.has(later.step));
        if (next) order.splice(order.indexOf(next.step), 0, step);
        else order.push(step);
        byStep.set(step, { ms: [], net: [] });
      }
      byStep.get(step).ms.push(ms);
      byStep.get(step).net.push(net);
    }
  return order.map((step) => {
    const { ms, net } = byStep.get(step);
    return { step, rounds: ms.length, ms: spread(ms), net: spread(net) };
  });
}

/** A statement's text as one short line, its values left out. */
export function statementLabel(text) {
  return text.replace(/\s+/g, " ").trim().slice(0, 88);
}

/**
 * One round's rest, from its statement log (`entries`: `client`, `text`,
 * `phase`, `start`, `end`) and the round's start and end: each statement
 * the search's own connection sent outside the case's legs and the
 * service's own bounded legs, with the program work before it (since the
 * connection's previous statement answered, or since the round started),
 * the work after its last statement, and the statements of the other
 * connections (the comment search, DG-216) as one span. The case's legs
 * and each run of the service's own bounded legs stand in the list as one
 * marker each (their statements counted, their time left out), so the
 * steps between them are placed: before the case's legs the transaction's
 * start; between them and the service's first own leg the session check,
 * the index check and the role map; between the ladder's legs and the
 * evidence's the policy step; after the evidence the page's hits, their
 * tags and the commit.
 */
export function restOf(entries, start, end) {
  const own = entries.find((e) => e.phase === "case")?.client;
  const mine = entries.filter((e) => e.client === own);
  const others = entries.filter((e) => e.client !== own);
  const steps = [];
  let previous = start;
  for (const e of mine) {
    if (e.phase === "service")
      steps.push({
        label: statementLabel(e.text),
        ms: e.end - e.start,
        before: e.start - previous,
      });
    else {
      const last = steps.at(-1);
      if (last?.marker === e.phase) last.count += 1;
      else steps.push({ marker: e.phase, count: 1, label: `[${e.phase}]` });
    }
    previous = e.end;
  }
  return {
    steps,
    after: end - previous,
    others: others.length
      ? {
          count: others.length,
          from: Math.min(...others.map((e) => e.start)) - start,
          to: Math.max(...others.map((e) => e.end)) - start,
        }
      : null,
  };
}

/** What a marker of `restOf` stands for. */
export const MARKERS = Object.freeze({
  case: "the case's ladder and evidence (timed apart)",
  own: "the service's own bounded leg over the 25 documents (left out)",
});

/**
 * The per-statement table of a case, from its rounds' rests (`restOf`):
 * the rounds whose statements match the first round's (`alike` of
 * `rounds`), each statement with the median and p95 of its time and of
 * the program work before it, each marker with its statement count, and
 * the work after the last statement and the other connections' span.
 */
export function statementTable(rests) {
  if (!rests.length)
    return { rounds: 0, alike: 0, rows: [], after: null, others: null };
  const shapeOf = (r) => r.steps.map((s) => s.label).join("\n");
  const shape = shapeOf(rests[0]);
  const alike = rests.filter((r) => shapeOf(r) === shape);
  const rows = rests[0].steps.map((step, i) =>
    step.marker
      ? {
          marker: step.marker,
          label: MARKERS[step.marker] ?? step.marker,
          statements: step.count,
        }
      : {
          label: step.label,
          statement: spread(alike.map((r) => r.steps[i].ms)),
          before: spread(alike.map((r) => r.steps[i].before)),
        },
  );
  const others = alike.filter((r) => r.others);
  return {
    rounds: rests.length,
    alike: alike.length,
    rows,
    after: spread(alike.map((r) => r.after)),
    others: others.length
      ? {
          statements: spread(others.map((r) => r.others.count)).median,
          from: spread(others.map((r) => r.others.from)),
          to: spread(others.map((r) => r.others.to)),
        }
      : null,
  };
}

const fixed = (v) => v.toFixed(2).padStart(6);
const both = ({ median, p95 }) => `${fixed(median)} / ${fixed(p95)} ms`;

/** The per-step table as lines for the log (median / p95). */
export function stepLines(table) {
  return [
    "    steps of the service (median / p95; net leaves out the ladder and evidence legs):",
    ...table.map(
      (row) =>
        `      ${row.step.padEnd(15)} whole ${both(row.ms)}  net ${both(row.net)}  (${row.rounds} rounds)`,
    ),
  ];
}

/** The per-statement table as lines for the log (median / p95). */
export function statementLines(table) {
  const lines = [
    `    statements on the search's connection, ${table.alike} of ${table.rounds} rounds with the same statements (median / p95):`,
  ];
  table.rows.forEach((row, i) => {
    lines.push(
      row.marker
        ? `      --  ${row.label}: ${row.statements} statements`
        : `      ${String(i + 1).padStart(2)}  work before ${both(row.before)}  statement ${both(row.statement)}  ${row.label}`,
    );
  });
  if (table.after)
    lines.push(
      `      after the last statement ${both(table.after)}` +
        (table.others
          ? `; other connections: ${table.others.statements} statements from ${both(table.others.from)} to ${both(table.others.to)} into the round`
          : ""),
    );
  return lines;
}
