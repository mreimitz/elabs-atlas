// Test data (DG-223a): a stand-in for the live story embed of `ws/fixture-til-layers` (the pilot's
// slide 3, `s-missing`): three layers, each a story step with a callout, as the RS-18 fidelity
// spike drew them (`steps.png`). An embed provider marks a stepping story with
// `data-story-stepping` (and `data-story-first` for `step=n`) and every step's parts with
// `data-story-step` and `data-story-role` (`target` or `callout`); the slide stepper sets their
// state. Colours only as role tokens; the live diagram embed replaces this (DG-289/DG-290).

const LAYERS = [
  {
    title: "AI / Agents / Copilots",
    body: "Asks the questions",
    callout: "1 · The question starts here",
  },
  {
    title: "Trusted Intelligence Layer",
    body: "Optimizes the data and performs analytical calculations",
    callout: "2 · Semantics, calculation, context",
  },
  {
    title: "Data Platforms · Apps · Warehouses",
    body: "Stores the data",
    callout: "3 · Fewer, cheaper queries reach the platform",
  },
];

const escape = (text) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const FIGURE =
  "margin: 0; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 24px 48px; border: none; background: none;";
const CALLOUT =
  "font-size: 24px; color: var(--pr-highlight); padding-left: 8px; line-height: 1.3;";
const TARGET =
  "border: 2px solid var(--pr-muted); border-radius: 12px; padding: 18px 24px; text-align: center; font-size: 28px; color: var(--pr-ink-inverse); background-color: transparent;";
const CAPTION = "font-size: 22px; color: var(--pr-muted); text-align: center;";

/** The stand-in markup of a stepping `::story` embed node. */
export function tilLayersEmbed(node) {
  const a = node?.attributes ?? {};
  const first = /^[1-9]\d*$/.test(String(a.step ?? "")) ? String(a.step) : "1";
  const steps = LAYERS.map(
    (layer, i) =>
      `<div data-story-step="${i + 1}" data-story-role="callout" style="${CALLOUT}">${escape(layer.callout)}</div>` +
      `<div data-story-step="${i + 1}" data-story-role="target" style="${TARGET}"><div style="font-weight: 600;">${escape(layer.title)}</div><div style="font-size: 22px; opacity: 0.8;">${escape(layer.body)}</div></div>`,
  ).join("");
  return `<figure data-embed="story" data-ref="${escape(a.ref ?? "")}"${node?.id ? ` data-id="${escape(node.id)}"` : ""} data-story-stepping="true" data-story-first="${first}" style="${FIGURE}">${steps}<figcaption style="${CAPTION}">${escape(a.caption ?? "")}</figcaption></figure>`;
}

/** The embed option of the renderer: the stand-in for the pilot's story, else the placeholder. */
export const fixtureEmbed = (node) =>
  node?.name === "story" &&
  node?.attributes?.ref === "ws/fixture-til-layers" &&
  node?.attributes?.mode === "stepping"
    ? tilLayersEmbed(node)
    : null;
