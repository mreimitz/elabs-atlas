/**
 * DG-548: the texts a new design starts with when it is not the next version of a published one.
 *
 * - `newPackageTexts` an empty theme package X: a theme X, a story design X and a document design
 *   X on the shipped base, and the package text naming the three. Both designs name the theme X,
 *   so what its author writes into the theme reaches them.
 * - `copiedDesignText` a published design's text under a new name: its name, version (1.0.0) and
 *   label replaced, every other line, comment and quote kept.
 * - `copiedPackageTexts` a published package's designs under new names, and the package text
 *   naming them. The designs' theme reference follows the copied theme.
 *
 * Nothing here links a copy to its original. Pure; the names are checked against the workspace
 * by content-services.mjs.
 */
import { isMap, isScalar, parseDocument, stringify } from "yaml";
import { packageMembers, packageText, withMember } from "./design-packages.mjs";
import { newDocumentDesignText } from "./document-design.mjs";
import { newStoryDesignText } from "./story-template-start.mjs";
import { newThemeText } from "./theme.mjs";

/** The version every design started under a new name begins with. */
export const FIRST_VERSION = "1.0.0";
/** The key that holds a design's name, by kind. */
export const DESIGN_NAME_KEYS = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
  "design-package": "package",
});
const MAX_NAME = 64;
const MAX_LABEL = 80;
/** How a package's designs are told apart in the titles of their drafts. */
const KIND_TITLES = Object.freeze({
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
});

/** `text` with top-level `key` holding the plain string `value`; every other line as written. */
function withValue(text, key, value) {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) return null;
  const node = doc.get(key, true);
  const written = stringify(value, { lineWidth: 0 }).trimEnd();
  if (isScalar(node) && node.range) {
    const source = text.slice(node.range[0], node.range[1]);
    // A block scalar spans lines and ends with one; it is set below.
    if (!/^[|>]/.test(source)) {
      const next = `${text.slice(0, node.range[0])}${written}${text.slice(node.range[1])}`;
      if (parseDocument(next).get?.(key) === value) return next;
    }
  }
  doc.set(key, value);
  return doc.toString({ lineWidth: 0 });
}

/** `text` without its top-level `key`. */
function withoutKey(text, key) {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents) || !doc.has(key)) return text;
  doc.delete(key);
  return doc.toString({ lineWidth: 0 });
}

/**
 * Design text `text` of `kind` as a design of its own: named `name`, version 1.0.0, labelled
 * `label` (a story design has no label; its description stays). `theme`, `{ from, to }`, renames
 * the theme a design names: its `theme: from` becomes `to` and a `theme-version` pin, which
 * counted the original's versions, goes. Null when the text is no design of that kind.
 */
export function copiedDesignText(kind, text, { name, label, theme = null }) {
  const key = DESIGN_NAME_KEYS[kind];
  const set = [
    [key, name],
    ["version", FIRST_VERSION],
    ...(kind === "story-template" || label === undefined
      ? []
      : [["label", label]]),
  ];
  let next = text;
  for (const [k, value] of set) {
    next = withValue(next, k, value);
    if (next === null) return null;
  }
  if (theme && kind !== "theme" && kind !== "design-package") {
    const named = parseDocument(next).get?.("theme");
    if (named === theme.from) {
      next = withValue(withoutKey(next, "theme-version"), "theme", theme.to);
      if (next === null) return null;
    }
  }
  // An alias elsewhere in the text can follow a value set here; what matters must read back.
  const read = parseDocument(next);
  return set.every(([k, value]) => read.get?.(k) === value) ? next : null;
}

/**
 * The names the designs of package `was` take in its copy `name`: `[{ kind, name, was }]` of
 * `members`. The theme, and a design named like the package, take the new name; `was-notes`
 * becomes `name-notes`, and any other design `notes` becomes `name-notes` too. Two designs of a
 * kind never share one: the second keeps its whole old name behind the new one.
 */
export function copiedNames(members, { was, name }) {
  const used = new Set();
  return members.map((m) => {
    const choices =
      m.kind === "theme" || m.name === was
        ? [name]
        : m.name.startsWith(`${was}-`)
          ? [`${name}${m.name.slice(was.length)}`, `${name}-${m.name}`]
          : [`${name}-${m.name}`];
    for (let at = 2; at <= members.length + 1; at += 1)
      choices.push(`${name}-${m.name}-${at}`);
    const next = choices.find((x) => !used.has(`${m.kind}\u0000${x}`));
    used.add(`${m.kind}\u0000${next}`);
    return { kind: m.kind, name: next, was: m.name };
  });
}

/** The first of `names` (`[{ name }]`) too long to be a design name, or null. */
export const tooLongName = (names) =>
  names.find((n) => n.name.length > MAX_NAME)?.name ?? null;

/** The title of the draft of a package's design of `kind`. */
export const titleOf = (label, kind) => `${label} (${KIND_TITLES[kind]})`;

/**
 * An empty theme package `name`: `{ text, members: [{ kind, name, title, text }] }`, the theme
 * first.
 */
export function newPackageTexts({ name, label, extendsTheme }) {
  // DG-611-c: `extendsTheme` (optional) the official system's theme a new one starts from.
  const members = [
    { kind: "theme", text: newThemeText({ name, label, extendsTheme }) },
    {
      kind: "story-template",
      text: newStoryDesignText({ name, label, theme: name }),
    },
    {
      kind: "document-design",
      text: newDocumentDesignText({ name, label, theme: name }),
    },
  ].map((m) => ({ ...m, name, title: titleOf(label, m.kind) }));
  return {
    text: packageText(
      members.reduce(
        (manifest, m) => withMember(manifest, { ...m, version: FIRST_VERSION }),
        { package: name, label, version: FIRST_VERSION },
      ),
    ),
    members,
  };
}

/**
 * The copy of package `manifest` as a package of its own, `name`: `{ text, members: [{ kind,
 * name, was, title, text }] }`. `texts` maps `kind\u0000name` to each design's published text
 * (without the build's header); a design whose text is missing or cannot be renamed is named in
 * `failed`.
 */
export function copiedPackageTexts(manifest, texts, { name, label }) {
  const before = packageMembers(manifest);
  const names = copiedNames(before, { was: manifest.package, name });
  const themeFrom = before.find((m) => m.kind === "theme")?.name;
  const theme = themeFrom === undefined ? null : { from: themeFrom, to: name };
  const failed = [];
  const members = [];
  for (const m of names) {
    const source = texts.get(`${m.kind}\u0000${m.was}`);
    const own = source === undefined ? null : labelOf(source);
    const memberLabel =
      m.name === name
        ? label
        : `${own ?? m.was} (${label})`.slice(0, MAX_LABEL);
    const text =
      source === undefined
        ? null
        : copiedDesignText(m.kind, source, {
            name: m.name,
            label: memberLabel,
            theme,
          });
    if (text === null) {
      failed.push(m.was);
      continue;
    }
    members.push({
      ...m,
      text,
      title: m.name === name ? titleOf(label, m.kind) : memberLabel,
    });
  }
  const { description } = manifest;
  return {
    failed,
    names,
    members,
    text: packageText(
      names.reduce(
        (next, m) =>
          withMember(next, { ...m, was: m.name, version: FIRST_VERSION }),
        {
          package: name,
          label,
          ...(description === undefined ? {} : { description }),
          version: FIRST_VERSION,
        },
      ),
    ),
  };
}

/** The `label` a design text writes, or null. */
function labelOf(text) {
  const value = parseDocument(text).get?.("label");
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
