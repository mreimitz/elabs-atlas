/** DG-592: the number formats, the conditional formats' looks and the theme's colours. */
import { describeFormat } from "./formats.mjs";
import { attributes, elements, first } from "./xml.mjs";

/** The first colours of the old palette, which files still name by number. */
const INDEXED = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080"
).split(" ");
/** Theme colour numbers in the order files use them: light and dark change places. */
const THEME_ORDER = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
];

export function themeColors(xml) {
  return THEME_ORDER.map((name) => {
    const inner = first(xml, name)?.inner ?? "";
    const value =
      first(inner, "srgbClr")?.attrs.val ??
      first(inner, "sysClr")?.attrs.lastClr;
    return value ? value.toUpperCase() : null;
  });
}

/** A colour lightened (tint above 0) or darkened, on its lightness. */
function tinted(hex, tint) {
  const rgb = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const light = (max + min) / 2;
  const next = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint;
  const spread = 1 - Math.abs(2 * light - 1);
  const scale = spread ? (1 - Math.abs(2 * next - 1)) / spread : 0;
  return rgb
    .map((part) =>
      Math.round(Math.min(1, Math.max(0, next + (part - light) * scale)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** A colour element's attributes as `{ rgb?, theme?, tint?, indexed? }`, or null. */
export function colorOf(attrs, theme) {
  if (!attrs) return null;
  const color = {};
  let base = attrs.rgb?.slice(-6).toUpperCase();
  if (attrs.theme !== undefined) {
    color.theme = Number(attrs.theme);
    base ??= theme[color.theme] ?? undefined;
  }
  if (attrs.indexed !== undefined) {
    color.indexed = Number(attrs.indexed);
    base ??= INDEXED[color.indexed];
  }
  if (attrs.tint !== undefined) color.tint = Number(attrs.tint);
  if (base && /^[0-9A-F]{6}$/.test(base))
    color.rgb = `#${color.tint ? tinted(base, color.tint) : base}`;
  return Object.keys(color).length ? color : null;
}

/** A differential format: `{ fill?, color?, bold?, italic?, strike?, underline? }`. */
function look(xml, theme) {
  const found = {};
  const fill = first(xml, "fill")?.inner ?? "";
  const paint =
    first(fill, "bgColor") ?? first(fill, "fgColor") ?? first(fill, "color");
  const background = colorOf(paint?.attrs, theme);
  if (background) found.fill = background;
  const font = first(xml, "font")?.inner ?? "";
  const color = colorOf(first(font, "color")?.attrs, theme);
  if (color) found.color = color;
  for (const [tag, key] of [
    ["b", "bold"],
    ["i", "italic"],
    ["strike", "strike"],
    ["u", "underline"],
  ]) {
    const mark = first(font, tag);
    if (mark && !/^(0|false|none)$/.test(mark.attrs.val ?? ""))
      found[key] = true;
  }
  return found;
}

/** `{ formats, looks, general }` of a bare styles part: formats by cell style. */
export function readStyles(xml, theme, take = () => {}) {
  const codes = new Map();
  for (const { attrs } of elements(
    first(xml, "numFmts")?.inner ?? "",
    "numFmt",
  )) {
    take("maxStyles");
    // Excel allows 255 characters; a longer code is left as General.
    if ((attrs.formatCode?.length ?? 0) <= 512)
      codes.set(Number(attrs.numFmtId), attrs.formatCode);
  }
  const known = new Map();
  const format = (id) => {
    let found = known.get(id);
    if (!found) known.set(id, (found = describeFormat(id, codes.get(id))));
    return found;
  };
  const xfs = first(xml, "cellXfs")?.inner ?? "";
  const formats = [];
  for (const match of xfs.matchAll(/<xf\b([^<>]*?)\/?>/g)) {
    take("maxStyles");
    formats.push(format(Number(attributes(match[1]).numFmtId ?? 0)));
  }
  const looks = [];
  for (const { inner } of elements(first(xml, "dxfs")?.inner ?? "", "dxf")) {
    take("maxStyles");
    looks.push(look(inner, theme));
  }
  return { formats, looks, general: format(0) };
}
