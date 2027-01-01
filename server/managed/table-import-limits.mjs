/**
 * DG-592: what an import of an Excel or CSV file may take on this server, each an operator
 * setting (docs/managed-deployment.md). `config.mjs` reads them; the import services use them.
 */
export const TABLE_IMPORT_LIMITS = Object.freeze({
  /** One file, as sent. */
  fileBytes: 200 * 1024 * 1024,
  /** Imports of one person still arriving or being worked out. */
  runningPerPerson: 1,
  /** Files worked out at the same time, everybody's. Each more needs `memoryMb` and a file. */
  running: 1,
  /** The file sizes of the unfinished and unused imports of one person, and of everybody. */
  storedBytesPerPerson: 400 * 1024 * 1024,
  storedBytes: 2 * 1024 * 1024 * 1024,
  /** The memory one file may take while it is worked out, in MiB; the file itself is beside it. */
  memoryMb: 1024,
});
/**
 * Everything stored, files still to be deleted included, stays below this many times
 * `storedBytes`, also for the person who left them: should deleting ever fail for good, starting
 * and stopping again and again cannot fill the database.
 */
export const STORED_CEILING = 2;
/** The environment variable that overrides each limit. */
export const TABLE_IMPORT_SETTINGS = Object.freeze({
  fileBytes: "ATLAS_TABLE_IMPORT_FILE_BYTES",
  runningPerPerson: "ATLAS_TABLE_IMPORT_RUNNING_PER_PERSON",
  running: "ATLAS_TABLE_IMPORT_RUNNING",
  storedBytesPerPerson: "ATLAS_TABLE_IMPORT_STORED_BYTES_PER_PERSON",
  storedBytes: "ATLAS_TABLE_IMPORT_STORED_BYTES",
  memoryMb: "ATLAS_TABLE_IMPORT_MEMORY_MB",
});
/** The largest value of each: past it the file would not fit the server's own structures. */
const MOST = Object.freeze({
  fileBytes: 1024 * 1024 * 1024,
  memoryMb: 65_536,
});

/** Whether `text` is a value the setting `name` takes. */
export const isImportLimit = (name, text) =>
  /^[1-9]\d{0,15}$/.test(text) &&
  Number(text) <= (MOST[name] ?? Number.MAX_SAFE_INTEGER);

/**
 * A file arrives in parts of this size; the last one holds what is left. The server gives one
 * request 15 seconds (app.mjs), so a part has to fit that on a slow line too.
 */
export const IMPORT_PART_BYTES = 1024 * 1024;
/** How long an import is kept after its last finished step. */
export const IMPORT_LIFE_MS = 30 * 60_000;

/** The kinds of file, by lower-case extension. */
const KINDS = Object.freeze({ xlsx: "workbook", xlsm: "workbook", csv: "csv" });
/** `workbook`, `csv` or null, by the extension alone. */
export function importKind(fileName) {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return null;
  const extension = fileName.slice(dot + 1).toLowerCase();
  return Object.hasOwn(KINDS, extension) ? KINDS[extension] : null;
}
