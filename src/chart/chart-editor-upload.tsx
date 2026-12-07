/**
 * DG-559 milestone 1: a CSV or Excel file uploaded into the chart's Data view, from the
 * "Upload file" control beside Row, Column and Swap, or dropped on the table. The file is read
 * in the browser (chart-upload.mjs, chart-xlsx.mjs) and replaces the chart's data in one edit,
 * so one Undo takes it back. A report under the toolbar says what was read and what was
 * skipped; it offers the workbook's sheets and whether the first row names the columns, and
 * each choice there replaces the data again as one more edit. The report goes when Undo takes
 * the upload back.
 *
 * A file that cannot be read, and a table the chart refuses, are said in the Data view's one
 * problem line; nothing is changed then.
 */
import { useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import {
  Button,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { Chart } from "../spec/chart-source.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";
import { SwitchRow } from "./chart-editor-fields";
import {
  UPLOAD_ACCEPT,
  buildTable,
  firstFilledSheet,
  readUploadFile,
  uploadData,
  uploadReportLines,
  type UploadFile,
  type UploadFormulas,
  type UploadReport,
} from "./chart-upload.mjs";

/** Makes one edit; whether it was made (a refusal is said by the Data view). */
export type UploadCommit = (edit: (chart: Chart) => ChartEditResult) => boolean;

interface UploadState {
  file: UploadFile;
  fileName: string;
  sheet: number;
  header: "auto" | boolean;
  report: UploadReport;
  /** The data the upload replaced, as text; null when it changed nothing. */
  before: string | null;
}

export interface ChartUpload {
  /** Reads the file and replaces the data with its table. */
  read: (file: File) => void;
  reading: string | null;
  state: UploadState | null;
  choose: (choice: { sheet?: number; header?: boolean }) => void;
  dismiss: () => void;
}

/**
 * The upload's state: `data` is the chart's data now, `commit` makes the edit, `refuse` says why
 * nothing changed.
 */
export function useChartUpload(
  data: Chart["data"],
  commit: UploadCommit,
  refuse: (message: string) => void,
): ChartUpload {
  const [state, setState] = useState<UploadState | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  // Undone: the data is again what the upload replaced, so the report is about nothing.
  const shown = useRef(data);
  useEffect(() => {
    if (shown.current === data) return;
    shown.current = data;
    setState((now) =>
      now?.before && now.before === JSON.stringify(data) ? null : now,
    );
  }, [data]);
  const run = (
    file: UploadFile,
    fileName: string,
    sheet: number,
    header: "auto" | boolean,
  ) => {
    const source = file.sheets[sheet];
    if (!source) return;
    const { table, report } = buildTable(source.grid, {
      header,
      decimalComma: file.decimalComma,
      detectDecimal: file.detectDecimal,
    });
    if (!table) {
      refuse(`“${fileName}”: ${report.error ?? "no table could be read."}`);
      setState(null);
      return;
    }
    let before: string | null = null;
    let formulas: UploadFormulas | undefined;
    const made = commit((now) => {
      const result = uploadData(now, table);
      formulas = result.formulas;
      const was = JSON.stringify(now.data);
      before = was === JSON.stringify(result.chart?.data) ? null : was;
      return result;
    });
    setState(
      made
        ? {
            file,
            fileName,
            sheet,
            header,
            before,
            report: {
              ...report,
              fileName,
              sheet: source.name,
              kind: file.kind,
              separator: file.separator,
              encoding: file.encoding,
              counts: source.counts,
              notOffered: file.notOffered,
              formulas,
            },
          }
        : null,
    );
  };
  const read = (picked: File) => {
    setReading(picked.name);
    void picked
      .arrayBuffer()
      .then((buffer) => readUploadFile(picked.name, new Uint8Array(buffer)))
      .then((file) => {
        if (file.error) {
          refuse(`“${picked.name}”: ${file.error}`);
          setState(null);
          return;
        }
        run(file, picked.name, firstFilledSheet(file.sheets), "auto");
      })
      .catch(() => refuse(`“${picked.name}” could not be read.`))
      .finally(() => setReading(null));
  };
  return {
    read,
    reading,
    state,
    choose: ({ sheet, header }) => {
      if (!state) return;
      run(
        state.file,
        state.fileName,
        sheet ?? state.sheet,
        sheet !== undefined ? "auto" : (header ?? state.header),
      );
    },
    dismiss: () => setState(null),
  };
}

/** The toolbar's "Upload file" control: a gray plate opening the file picker. */
export function ChartUploadButton({ upload }: { upload: ChartUpload }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        data-data-action="upload"
        disabled={upload.reading !== null}
        onClick={() => input.current?.click()}
      >
        <Upload aria-hidden="true" />
        Upload file
      </Button>
      <input
        ref={input}
        type="file"
        accept={UPLOAD_ACCEPT}
        hidden
        data-part="chart-upload-input"
        aria-label="Upload a CSV or Excel file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) upload.read(file);
        }}
      />
    </>
  );
}

/** What the last upload read and skipped, with its sheet and header choices. */
export function ChartUploadReport({ upload }: { upload: ChartUpload }) {
  const { state, reading } = upload;
  if (reading)
    return (
      <p
        data-part="chart-upload-report"
        data-state="reading"
        className="m-0 text-sm text-muted-foreground"
      >
        Reading “{reading}”…
      </p>
    );
  if (!state) return null;
  const { summary, details } = uploadReportLines(state.report);
  const sheets = state.file.sheets;
  return (
    <section
      data-part="chart-upload-report"
      data-state="read"
      aria-label="What the upload read"
      className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <p data-part="chart-upload-summary" className="m-0 font-medium">
          {summary}
        </p>
        <div className="ms-auto flex flex-wrap items-center gap-3">
          {sheets.length > 1 ? (
            <Select
              value={String(state.sheet)}
              onValueChange={(value) => upload.choose({ sheet: Number(value) })}
            >
              <SelectTrigger
                aria-label="Sheet"
                data-part="chart-upload-sheet"
                className="h-8 min-w-32 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sheets.map((sheet, index) => (
                  <SelectItem
                    key={`${index}-${sheet.name ?? ""}`}
                    value={String(index)}
                  >
                    {sheet.name ?? `Sheet ${index + 1}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <div data-part="chart-upload-header">
            <SwitchRow
              label="First row names the columns"
              checked={state.report.header ?? true}
              onChange={(header) => upload.choose({ header })}
            />
          </div>
          <IconButton
            label="Close the report"
            icon={<X aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            data-part="chart-upload-dismiss"
            onClick={upload.dismiss}
          />
        </div>
      </div>
      <ul
        data-part="chart-upload-details"
        className="m-0 flex list-none flex-col gap-0.5 p-0 text-muted-foreground"
      >
        {details.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
