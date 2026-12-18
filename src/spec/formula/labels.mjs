/**
 * DG-596: labels and keys. People write `{Day rate}`; Atlas stores `{day_rate}`, so renaming a
 * column or value changes no stored formula. Only the inside of `{…}` is touched: never a text in
 * quotes, never a function name. Pure and React free; never throws.
 */
import { operatorOf, tokenize } from "./tokens.mjs";

/** @typedef {{ key: string, label?: string }} LabelledName */

/**
 * The text as an author typed it, as it is stored: a leading `=` dropped, `×` `÷` `−` written
 * `*` `/` `-`, function names in capitals, and each `{label}` (any case, spaces round it
 * ignored) written as `{key}`. A label that names no one, or more than one, is left as typed.
 * @param {string} display
 * @param {LabelledName[]} names
 * @returns {string}
 */
export function readFormula(display, names) {
  const text = String(display ?? "");
  try {
    const list = Array.isArray(names) ? names : [];
    const tokens = tokenize(text);
    let out = "";
    let at = 0;
    let skip = false;
    if (tokens[0]?.type === "operator" && tokens[0].text === "=") {
      // The `=` and the spaces after it go.
      skip = true;
      at = tokens[0].to;
      while (at < text.length && /\s/u.test(text[at])) at += 1;
    }
    for (const token of tokens.slice(skip ? 1 : 0)) {
      out += text.slice(at, token.from);
      at = token.to;
      if (token.type === "ref" && token.closed !== false)
        out += `{${keyFor(token.text.slice(1, -1).trim(), list, token.text.slice(1, -1))}}`;
      else if (token.type === "function") out += token.text.toUpperCase();
      else if (token.type === "operator") out += operatorOf(token.text);
      else out += token.text;
    }
    return out + text.slice(at);
  } catch {
    return text;
  }
}

function keyFor(inside, names, raw) {
  const exact = names.filter((name) => (name.label ?? name.key) === inside);
  if (exact.length === 1) return exact[0].key;
  const lower = inside.toLowerCase();
  const loose = names.filter(
    (name) => (name.label ?? name.key).toLowerCase() === lower,
  );
  if (exact.length === 0 && loose.length === 1) return loose[0].key;
  if (exact.length === 0 && loose.length === 0) {
    // Already a key: keep it, without the spaces round it.
    if (names.some((name) => name.key === inside)) return inside;
  }
  return raw;
}

/**
 * The stored formula as the editor shows it: each `{key}` as `{label}`. A key without a label,
 * an unknown key, or a label that holds a brace stays a key.
 * @param {string} stored
 * @param {LabelledName[]} names
 * @returns {string}
 */
export function showFormula(stored, names) {
  const text = String(stored ?? "");
  try {
    const byKey = new Map();
    for (const name of Array.isArray(names) ? names : [])
      if (!byKey.has(name.key)) byKey.set(name.key, name);
    let out = "";
    let at = 0;
    for (const token of tokenize(text)) {
      if (token.type !== "ref" || token.closed === false) continue;
      out += text.slice(at, token.from);
      at = token.to;
      const inside = token.text.slice(1, -1);
      const label = byKey.get(inside.trim())?.label;
      out +=
        typeof label === "string" && label !== "" && !/[{}]/.test(label)
          ? `{${label}}`
          : token.text;
    }
    return out + text.slice(at);
  } catch {
    return text;
  }
}
