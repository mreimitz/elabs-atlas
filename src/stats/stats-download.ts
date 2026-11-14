/**
 * DG-217: saves a statistics table's CSV (`stats-model.ts`, `csvText`) as a file. The text is
 * built from the rows on screen, so the file holds the screen's numbers.
 */
export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next task: the download has started from the click.
  setTimeout(() => URL.revokeObjectURL(url));
}
