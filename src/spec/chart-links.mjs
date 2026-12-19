/**
 * DG-565 part D: the rows of a flow (sankey) and of a network, read as links. React free; the
 * format checks (chart-source.mjs), the chart checks (chart-checks.mjs) and the drawing
 * (src/chart/chart-links-model.mjs) read them through here, so all three agree on what is drawn.
 *
 * One row is one link: `encoding.x` names where it starts, `encoding.series` where it goes (both
 * text columns), and the one `encoding.y` column how much flows or how strong the link is.
 *
 * - Names stand in the order they first appear, from before to.
 * - Two rows of the same pair are one link; their amounts add up.
 * - A row is left out, with its reason, when a name is empty (`empty`), it links a name to
 *   itself (`self`), it has no amount (`no-amount`; a network draws such a link without a
 *   weight), its amount is negative, or in a flow not above zero (`not-positive`), it would bring
 *   in a name past `LINK_LIMITS.names` (`over-limit`), or, in a flow, it leads back to a name
 *   the flow already passed (`loop`): a flow runs one way.
 *
 * Exports
 * - `LINK_FORMS`, `LINK_LIMITS`, `isLinkForm(form)`.
 * - `readLinks(rows, at, { flow })`: `{ names, links, skipped }` (`at`: column indexes `from`,
 *   `to`, `amount`).
 * - `linksOfChart(chart)`: `readLinks` of a normalized chart, null when its columns are missing.
 * - `checkLinks(report, value, context, tools)`: the format's own refusals for a link form.
 */

/** The forms that read one row per link. */
export const LINK_FORMS = Object.freeze(["flow", "network"]);
/** Whether form `form` reads one row per link. */
export const isLinkForm = (form) => LINK_FORMS.includes(form);
/** How many names a flow or a network holds, so a reader can follow it. */
export const LINK_LIMITS = Object.freeze({ names: 60 });

const isMissing = (value) => value === undefined || value === null;
const text = (cell) => (isMissing(cell) ? "" : String(cell).trim());

/** Whether `to` reaches `from` through the links so far (`next`: name to names). */
function reaches(next, from, to) {
  const stack = [from];
  const seen = new Set();
  while (stack.length > 0) {
    const at = stack.pop();
    if (at === to) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    stack.push(...(next.get(at) ?? []));
  }
  return false;
}

export function readLinks(rows, at, options = {}) {
  const flow = options.flow === true;
  const names = [];
  const known = new Set();
  const links = [];
  const byPair = new Map();
  const next = new Map();
  const skipped = [];
  for (const [row, cells] of rows.entries()) {
    const from = text(cells[at.from]);
    const to = text(cells[at.to]);
    const raw = at.amount >= 0 ? cells[at.amount] : null;
    const amount = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    const leave = (reason) => skipped.push({ row, from, to, reason });
    if (from === "" || to === "") {
      leave("empty");
      continue;
    }
    if (from === to) {
      leave("self");
      continue;
    }
    if (amount === null && flow) {
      leave("no-amount");
      continue;
    }
    if (amount !== null && (amount < 0 || (flow && amount === 0))) {
      leave("not-positive");
      continue;
    }
    const added = [from, to].filter((name) => !known.has(name));
    if (known.size + added.length > LINK_LIMITS.names) {
      leave("over-limit");
      continue;
    }
    const pair = `${from}\u0000${to}`;
    const met = byPair.get(pair);
    if (met === undefined && flow && reaches(next, to, from)) {
      leave("loop");
      continue;
    }
    for (const name of added) {
      known.add(name);
      names.push(name);
    }
    if (met !== undefined) {
      const link = links[met];
      link.rows.push(row);
      if (amount !== null) link.value = (link.value ?? 0) + amount;
      continue;
    }
    byPair.set(pair, links.length);
    links.push({ source: from, target: to, value: amount, rows: [row] });
    if (!next.has(from)) next.set(from, []);
    next.get(from).push(to);
  }
  return { names, links, skipped };
}

/** `readLinks` of a normalized chart; null when its x, series or value column is missing. */
export function linksOfChart(chart) {
  const columns = chart.data.columns;
  const index = (key) =>
    isMissing(key) ? -1 : columns.findIndex((column) => column.key === key);
  const at = {
    from: index(chart.encoding.x),
    to: index(chart.encoding.series),
    amount: index(chart.encoding.y?.[0]),
  };
  if (at.from < 0 || at.to < 0) return null;
  return readLinks(chart.data.rows, at, { flow: chart.form === "flow" });
}

/**
 * The format's refusals for a flow or a network (`context`: `{ table, form, encoding }` as
 * chart-source.mjs reads them): `x` is a text column and `series` names the column a link goes
 * to. Rows that cannot be drawn are no error: the check `links-drawn` names them.
 */
export function checkLinks(report, context) {
  if (!isLinkForm(context.form)) return;
  const { encoding, table } = context;
  if (!encoding || typeof encoding !== "object") return;
  const kind = context.form === "flow" ? "A flow" : "A network";
  if (isMissing(encoding.series))
    report.add(
      "missing-prop",
      ["encoding", "series"],
      `${kind} reads one row per link: \`x\` names where it starts and \`series\` the text column of where it goes.`,
    );
  const x = table?.columns.get(encoding.x);
  if (x && x.type !== "text")
    report.add(
      "bad-column-type",
      ["encoding", "x"],
      `${kind} names where each link starts in a text column; \`${encoding.x}\` is a ${x.type} column.`,
    );
}
