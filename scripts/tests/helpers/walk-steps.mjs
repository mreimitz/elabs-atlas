/**
 * DG-246: which steps of the hosted browser walk (`managed-e2e-browser.mjs`) a run takes. A
 * step is `{ name, needs?, run }`; `needs` names earlier steps whose data it uses. `--only`
 * runs the named steps, `--from` every step from the named one on; either way a selected
 * step's needs run first (transitively), and the steps keep the walk's order.
 */
export function selectSteps(steps, { only = [], from = null } = {}) {
  const byName = new Map(steps.map((step, index) => [step.name, index]));
  for (const [index, step] of steps.entries())
    for (const need of step.needs ?? [])
      if (!(byName.get(need) < index))
        throw new Error(`${step.name} needs ${need}, which is no earlier step`);
  if (only.length && from)
    throw new Error("--only and --from cannot be combined.");
  const unknown = [...only, ...(from ? [from] : [])].filter(
    (name) => !byName.has(name),
  );
  if (unknown.length)
    throw new Error(
      `Unknown walk step ${unknown.join(", ")}. The steps, in order:\n  ${steps
        .map((step) => step.name)
        .join("\n  ")}`,
    );
  const chosen = new Set(
    only.length
      ? only
      : steps.slice(from ? byName.get(from) : 0).map((step) => step.name),
  );
  const added = [];
  const visit = (name) => {
    for (const need of steps[byName.get(name)].needs ?? [])
      if (!chosen.has(need)) {
        chosen.add(need);
        added.push({ step: need, for: name });
        visit(need);
      }
  };
  for (const name of [...chosen]) visit(name);
  return { steps: steps.filter((step) => chosen.has(step.name)), added };
}
