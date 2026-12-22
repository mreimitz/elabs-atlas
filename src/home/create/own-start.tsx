/**
 * DG-580: what stands in the picture's place until the person has added what it is drawn from: a
 * file (a document, or a chart's data), or rows pasted from a spreadsheet.
 */
import { useId, useRef, useState } from "react";
import { Button, cn } from "@elabs-ai/components-ui";
import { UPLOAD_ACCEPT } from "../../chart/chart-upload.mjs";
import {
  FILE_IMPORT_LABELS,
  IMPORT_FILE_ACCEPT,
  YAML_IMPORT_EXTENSIONS,
} from "../../managed/file-import";
import type { Draft, Loaded } from "./draft-model";
import { CREATE_LABELS } from "./labels";
import { SHEET_ACCEPT } from "./table-draft";

interface OwnStartProps {
  draft: Draft;
  loaded: Loaded;
  locked: boolean;
  /** What stands in the paste field; the sheet keeps it while a menu shows another choice. */
  rows: string;
  onRows: (rows: string) => void;
  onFile: (file: File) => void;
  /** Reads the rows; called again with the same ones, it does nothing. */
  onPaste: (rows: string) => void;
}

export function OwnStart({
  asks,
  ...props
}: OwnStartProps & { asks: "file" | "paste" }) {
  return asks === "file" ? <FilePlace {...props} /> : <PastePlace {...props} />;
}

function FilePlace({ draft, loaded, locked, onFile }: OwnStartProps) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [over, setOver] = useState(false);
  const document_ = draft.type === "document";
  const file = document_ ? draft.document.file : null;
  const converts = loaded.files === "available";
  const table = draft.type === "table";
  const error = document_
    ? ""
    : table
      ? draft.table.data.error
      : draft.chart.data.error;
  const take = (files: FileList | null | undefined) => {
    if (files?.[0] && !locked) onFile(files[0]);
  };
  return (
    <div
      data-slot="create-own-start"
      data-over={over || undefined}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        take(event.dataTransfer.files);
      }}
      className={cn(
        "absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-y-auto p-6 text-center",
        over && "bg-muted",
      )}
    >
      {file ? (
        <p className="max-w-full text-sm font-medium wrap-anywhere">
          {file.name}
        </p>
      ) : null}
      <p id={hintId} className="max-w-72 text-sm text-muted-foreground">
        {table
          ? CREATE_LABELS.tableFileHint
          : !document_
            ? CREATE_LABELS.dataFileHint
            : converts
              ? CREATE_LABELS.fileDraft
              : FILE_IMPORT_LABELS.yamlOnly}
      </p>
      {error ? (
        <p role="alert" className="max-w-72 text-sm text-destructive-text">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="secondary"
        disabled={locked}
        aria-describedby={hintId}
        data-own-start-action=""
        onClick={() => input.current?.click()}
        className="max-[860px]:h-11"
      >
        {file ? CREATE_LABELS.chooseOther : CREATE_LABELS.chooseFile}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={
          table
            ? SHEET_ACCEPT
            : !document_
              ? UPLOAD_ACCEPT
              : converts
                ? IMPORT_FILE_ACCEPT
                : YAML_IMPORT_EXTENSIONS.join(",")
        }
        onChange={(event) => {
          take(event.currentTarget.files);
          // The same file can be chosen again after it was corrected.
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}

function PastePlace({ draft, locked, rows, onRows, onPaste }: OwnStartProps) {
  const errorId = useId();
  const table = draft.type === "table";
  const { error } = table ? draft.table.data : draft.chart.data;
  return (
    <div
      data-slot="create-own-start"
      className="absolute inset-0 flex flex-col gap-1.5 p-3"
    >
      <label className="flex min-h-0 flex-1 flex-col gap-1.5">
        <span className="text-xs leading-4 text-muted-foreground">
          {table ? CREATE_LABELS.tablePasteHint : CREATE_LABELS.pasteHint}
        </span>
        <textarea
          value={rows}
          readOnly={locked}
          spellCheck={false}
          data-own-start-action=""
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder={
            table
              ? "Supplier\tDay rate\nAlder & Co\t1450\nFernbrook\t1280"
              : "Month\tRevenue\nJan\t120\nFeb\t148"
          }
          onChange={(event) => {
            const { value } = event.currentTarget;
            onRows(value);
            // Pasted rows are read at once; typed ones when the field is left.
            const { inputType } = event.nativeEvent as InputEvent;
            if (
              inputType === "insertFromPaste" ||
              inputType === "insertFromDrop"
            )
              onPaste(value);
          }}
          onBlur={() => onPaste(rows)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
              return;
            // These keys create elsewhere; here the rows are read and drawn first.
            event.preventDefault();
            event.stopPropagation();
            onPaste(rows);
          }}
          className="min-h-0 flex-1 resize-none rounded-sm bg-muted p-2 font-mono text-sm focus-ring-inset placeholder:text-muted-foreground max-[860px]:text-base"
        />
      </label>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="max-h-1/2 shrink-0 overflow-y-auto text-sm text-destructive-text"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
