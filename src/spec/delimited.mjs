/**
 * Separated text (CSV, copied cells) as records of text cells. Pure, no DOM: the chart's upload
 * (src/chart/chart-upload.mjs), the Create window's new table and the hosted `workbook` tool
 * read text the same way.
 */
/** The separators a text may use, and their names. */
export const SEPARATORS = Object.freeze({
  ",": "comma",
  ";": "semicolon",
  "\t": "tab",
});

/**
 * Records of separated text: a quoted field may hold the separator, line breaks and `""`; a
 * quote inside an unquoted field is kept as it is. Stops after `limit` records.
 */
export function parseDelimited(text, separator, limit = Infinity) {
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  let started = false;
  const endField = () => {
    record.push(field);
    field = "";
    started = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  for (let at = 0; at < text.length && records.length < limit; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === '"') {
        if (text[at + 1] === '"') {
          field += '"';
          at += 1;
        } else quoted = false;
      } else field += char;
    } else if (char === '"' && !started && field === "") {
      quoted = true;
      started = true;
    } else if (char === separator) endField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      endRecord();
    } else {
      field += char;
      started = true;
    }
  }
  if (records.length < limit && (field !== "" || record.length > 0 || started))
    endRecord();
  return records;
}

/**
 * The separator of a text: the one that splits the first lines into the same number of
 * fields, more than one, most often; a first line `sep=X` names it.
 */
export function detectSeparator(text) {
  const named = /^sep=(.)\r?\n/i.exec(text);
  if (named && named[1] && named[1] in SEPARATORS)
    return { separator: named[1], named: true };
  let best = { separator: ",", score: -1 };
  for (const separator of Object.keys(SEPARATORS)) {
    const records = parseDelimited(text, separator, 30).filter((record) =>
      record.some((field) => field.trim() !== ""),
    );
    const widths = new Map();
    for (const record of records)
      widths.set(record.length, (widths.get(record.length) ?? 0) + 1);
    let score = 0;
    for (const [width, times] of widths)
      if (width > 1) score = Math.max(score, times * 1000 + width);
    if (score > best.score) best = { separator, score };
  }
  return { separator: best.separator, named: false };
}

/** A text file as one sheet: separator found, decimal comma with a semicolon. */
export function readDelimitedText(source) {
  let text = source.replace(/^\uFEFF/, "");
  const { separator, named } = detectSeparator(text);
  if (named) text = text.replace(/^[^\n]*\n/, "");
  return {
    grid: parseDelimited(text, separator),
    separator,
    decimalComma: separator === ";",
    detectDecimal: true,
  };
}
