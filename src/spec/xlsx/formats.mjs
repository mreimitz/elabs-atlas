/**
 * DG-592 (from DG-559): number formats of a workbook, and a number or date serial as text.
 */

// ---------------------------------------------------------------- formats

const BUILTIN_FORMATS = {
  9: "percent",
  10: "percent",
  14: "day",
  15: "day",
  16: "day",
  17: "month",
  18: "time",
  19: "time",
  20: "time",
  21: "time",
  22: "day",
  45: "time",
  46: "elapsed",
  47: "time",
};
for (let id = 27; id <= 36; id += 1) BUILTIN_FORMATS[id] = "day";
for (let id = 50; id <= 58; id += 1) BUILTIN_FORMATS[id] = "day";

/**
 * What a number format shows: `number`, `percent`, `day`, `month` (a month name alone too),
 * `year`, `time` (of day) or `elapsed` (`[h]:mm`, a length of time).
 */
export function formatKind(id, code) {
  if (code === undefined) return BUILTIN_FORMATS[id] ?? "number";
  const written = code
    .split(";")[0]
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "");
  if (/\[(h+|m+|s+)\]/i.test(written)) return "elapsed";
  const shown = written.replace(/\[[^\]]*\]/g, "").toLowerCase();
  if (shown.includes("%")) return "percent";
  if (/[dy]/.test(shown))
    return /d/.test(shown) ? "day" : /m/.test(shown) ? "month" : "year";
  if (/[hs]/.test(shown)) return "time";
  if (/m/.test(shown)) return "month";
  return "number";
}

const pad = (value, width = 2) => String(value).padStart(width, "0");

/** A date serial as the sheet shows it. */
export function serialText(serial, kind, date1904 = false) {
  if (kind === "elapsed") {
    const minutes = Math.round(Math.abs(serial) * 1440);
    return `${serial < 0 ? "-" : ""}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  if (kind === "time") {
    const minutes = Math.round((serial - Math.floor(serial)) * 1440) % 1440;
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }
  let days = Math.floor(serial);
  // The 1900 system counts a 29 February 1900 that never was.
  if (!date1904 && days < 60) days += 1;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(base + days * 86_400_000);
  const year = pad(date.getUTCFullYear(), 4);
  if (kind === "year") return year;
  const month = `${year}-${pad(date.getUTCMonth() + 1)}`;
  return kind === "month" ? month : `${month}-${pad(date.getUTCDate())}`;
}

// A formatter is made once: `toLocaleString` with options makes a new one for every cell.
const PLAIN = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumSignificantDigits: 15,
});

/** A number in digits: never with an exponent, which no column of numbers takes. */
export function plainNumber(value) {
  // Up to 15 digits nothing is rounded, so the number's own words are the same.
  const text = String(value);
  const own =
    text.length <= 15 || (text.length === 16 && text.includes("."))
      ? /^-?\d+(\.\d+)?$/.test(text) && !Object.is(value, -0)
      : false;
  return own ? text : PLAIN.format(value);
}

/** The formatters of the formats met; a file may name many, so only some are kept. */
const FORMATTERS = new Map();
const FORMATTERS_MAX = 500;
function formatter(grouping, whole, least, most) {
  const key = `${grouping}|${whole}|${least}|${most}`;
  let found = FORMATTERS.get(key);
  if (!found) {
    if (FORMATTERS.size >= FORMATTERS_MAX) FORMATTERS.clear();
    found = new Intl.NumberFormat("en-US", {
      useGrouping: grouping,
      minimumIntegerDigits: whole,
      minimumFractionDigits: least,
      maximumFractionDigits: most,
    });
    FORMATTERS.set(key, found);
  }
  return found;
}

// ---------------------------------------------------------------- DG-592: the whole format

const BUILTIN_CODES = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0;(#,##0)",
  38: "#,##0;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  48: "##0.0E+0",
  49: "@",
};

const CURRENCIES =
  /(?<![A-Za-z])(CHF|EUR|USD|GBP|JPY|CNY|SEK|NOK|DKK|PLN|CZK|HUF|CAD|AUD|NZD|INR|Fr\.)(?![A-Za-z])|[€$£¥₹]/;

/** The sections of a format code, split at ";" outside quotes, brackets and escapes. */
function sections(code) {
  return (
    code.match(/"[^"]*"?|\\.|_.|\*.|\[[^\]]*\]?|[^;"\\[_*]+|[;_*]/g)?.reduce(
      (found, token) => {
        if (token === ";") found.push("");
        else found[found.length - 1] += token;
        return found;
      },
      [""],
    ) ?? [""]
  );
}

/**
 * A code without its quoted text, escapes, pads (`_x`) and fills (`*x`), whose letters are no
 * date letters. One pass from the left, so none of them can hide where another ends.
 */
const bareCode = (code) =>
  code.replace(/(\[[^\]]*\]?)|"[^"]*"?|\\.|_.|\*./g, "$1");

/** A section as literals before and after its digits, and how the digits are written. */
function pattern(section) {
  const found = {
    before: "",
    after: "",
    digits: "",
    percent: 0,
    currency: null,
    general: false,
    /** The digit groups and the literals that stand between them. */
    runs: [],
    split: false,
  };
  const literal = (text) => {
    if (found.digits) found.after += text;
    else found.before += text;
  };
  const digits = (text) => {
    if (found.digits && found.after) {
      found.runs.push({ literal: found.after });
      found.after = "";
      found.split = true;
    }
    found.digits += text;
    found.runs.push({ digits: text });
  };
  const tokens =
    section.match(
      /[Gg]eneral|GENERAL|"[^"]*"?|\\.|_.|\*.|\[[^\]]*\]?|E[+-]0+|[0#?][0#?,.]*|\.[0#?]+,*|[\s\S]/g,
    ) ?? [];
  for (const token of tokens) {
    const head = token[0];
    if (head === '"') literal(token.replace(/"/g, ""));
    else if (head === "\\") literal(token.slice(1));
    else if (token.length === 7 && /^general$/i.test(token)) {
      found.general = true;
      digits(token);
    } else if (head === "_") continue;
    // A fill repeats its character to the column's width; a space stays one space.
    else if (head === "*") literal(token === "* " ? " " : "");
    else if (head === "[") {
      const symbol = /^\[\$([^\]-]*)/.exec(token)?.[1];
      if (symbol) {
        found.currency = symbol;
        literal(symbol);
      }
    } else if (/^E[+-]/.test(token)) found.exponent = token.length - 2;
    else if (/^[0#?.]/.test(token) && /[0#?]/.test(token)) digits(token);
    else {
      if (token === "%") found.percent += 1;
      literal(token);
    }
  }
  return found;
}

/**
 * A number format: `{ code, kind, decimals, grouping, currency?, unit? }`. `kind` is `general`,
 * `number`, `currency`, `percent`, `scientific`, `fraction`, `text`, `date`, `datetime`,
 * `month`, `year`, `time` or `duration`.
 */
export function describeFormat(id, code) {
  const written = code ?? BUILTIN_CODES[id] ?? "General";
  const cleaned = bareCode(written);
  const basic = formatKind(id, code === undefined ? undefined : cleaned);
  const format = { code: written, kind: basic, decimals: 0, grouping: false };
  if (basic === "elapsed") format.kind = "duration";
  else if (basic === "day") {
    const shown = cleaned.replace(/\[[^\]]*\]/g, "");
    format.kind = /h/i.test(shown) ? "datetime" : "date";
  }
  if (basic !== "number" && basic !== "percent") return format;
  if (/^general$/i.test(written)) return { ...format, kind: "general" };
  const section = sections(written)[0];
  if (sections(cleaned)[0].includes("@")) return { ...format, kind: "text" };
  const found = pattern(section);
  if (found.general) format.kind = "general";
  const point = found.digits.indexOf(".");
  format.decimals =
    point < 0 ? 0 : found.digits.slice(point + 1).replace(/,/g, "").length;
  format.grouping = !found.general && /[0#?],[0#?]/.test(found.digits);
  if (basic === "percent") return format;
  if (found.exponent !== undefined) return { ...format, kind: "scientific" };
  if (/[0#?]\s*\/\s*[0#?\d]/.test(section))
    return { ...format, kind: "fraction" };
  const words = `${found.before} ${found.after}`;
  const currency = found.currency ?? CURRENCIES.exec(words)?.[0] ?? null;
  if (currency) {
    format.kind = "currency";
    format.currency = currency;
  }
  const unit = words
    .replace(currency ?? "", "")
    .replace(/[()+\-:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (unit) format.unit = unit;
  return format;
}

/** Whole digits laid into the placeholders from the right (`000-00-0000`). */
function spread(amount, runs) {
  let rest = plainNumber(Math.round(Math.abs(amount))).replace(/^0$/, "");
  let shown = "";
  for (const run of [...runs].reverse()) {
    if (run.literal !== undefined) {
      shown = run.literal + shown;
      continue;
    }
    for (const place of [...run.digits].reverse()) {
      if (place === ",") continue;
      const digit = rest.slice(-1);
      rest = rest.slice(0, -1);
      shown = (digit || { 0: "0", "?": " " }[place] || "") + shown;
    }
  }
  return rest + shown;
}

const DATE_KINDS = ["date", "datetime", "month", "year", "time", "duration"];

/** A condition of a section (`[>=1000]`). */
const CONDITION = /\[(<=|>=|<>|[<>=])(-?[\d.]+)\]/;
const HOLDS = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "=": (a, b) => a === b,
  "<>": (a, b) => a !== b,
};

/**
 * The first section whose condition holds, else the first without one; null when the code has
 * no conditions. A negative number keeps its sign, which Excel drops in some of these.
 */
function chosen(parts, value) {
  const tests = parts.slice(0, 2).map((part) => CONDITION.exec(part));
  if (!tests.some(Boolean)) return null;
  const at = tests.findIndex((t) => t && HOLDS[t[1]](value, Number(t[2])));
  if (at >= 0) return parts[at];
  return parts.slice(0, 3).find((part) => !CONDITION.test(part)) ?? "General";
}

/**
 * A number as the format's code writes it. A date format writes none here: what reaches this
 * with one is no date (a negative number), and is shown plain.
 */
export function showNumber(value, format) {
  const { kind, code } = format;
  if (
    kind === "text" ||
    kind === "fraction" ||
    DATE_KINDS.includes(kind) ||
    /^general$/i.test(code)
  )
    return plainNumber(value);
  // A section with the text placeholder "@" is for text, never for a number.
  const parts = sections(code).filter((part) => !bareCode(part).includes("@"));
  let section = chosen(parts, value);
  let amount = value;
  // An empty section is one that is there, and shows nothing.
  if (section === null) {
    section = parts[0];
    if (value < 0 && parts.length > 1) {
      section = parts[1];
      amount = -value;
    } else if (value === 0 && parts.length > 2) section = parts[2];
  }
  const found = pattern(section);
  if (!found.digits) return `${found.before}${found.after}`.trim();
  if (found.general) {
    const sign = amount < 0 ? "-" : "";
    const digits = plainNumber(Math.abs(amount));
    return `${sign}${found.before}${digits}${found.after}`.trim();
  }
  if (kind === "scientific")
    return amount.toExponential(format.decimals).replace("e", "E");
  const scale = /,+$/.exec(found.digits)?.[0].length ?? 0;
  amount = (amount * 100 ** found.percent) / 1000 ** scale;
  if (found.split && !found.digits.includes(".")) {
    const sign = amount < 0 && Math.round(Math.abs(amount)) ? "-" : "";
    const laid = spread(amount, found.runs);
    return `${sign}${found.before}${laid}${found.after}`.trim();
  }
  const [whole, fraction = ""] = found.digits.replace(/,+$/, "").split(".");
  const most = Math.min(fraction.replace(/,/g, "").length, 20);
  const least = Math.min((fraction.match(/0/g) ?? []).length, most);
  const digits = formatter(
    /[0#?],[0#?]/.test(whole),
    Math.max(1, Math.min((whole.match(/0/g) ?? []).length, 21)),
    least,
    most,
  ).format(Math.abs(amount));
  const sign = amount < 0 && /[1-9]/.test(digits) ? "-" : "";
  // Without a "0" before the point, a zero there is not written (`??`, `#.00`).
  const written = whole.includes("0")
    ? digits
    : digits.replace(/^0(?=\.|$)/, "");
  return `${sign}${found.before}${written}${found.after}`.trim();
}
