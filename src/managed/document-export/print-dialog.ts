/**
 * The browser's print dialog, shared by a document's PDF (DG-141, `print-document.tsx`) and a
 * chart's (DG-560, `charts/chart-export.tsx`): one print at a time, and the page's title as the
 * suggested file name. React free and small, so a chart does not load the document's print code.
 */
import { abortReason } from "./print-settle";

/** How long `openPrintDialog` waits for the dialog to close before it lets go, ms. */
const DIALOG_CAP = 10 * 60_000;

let printing = false;

/** A print was asked for while another one is still being prepared or open. */
export class PrintBusyError extends Error {
  constructor() {
    super(
      "Atlas is already preparing a print. Finish or cancel that one, then try again.",
    );
    this.name = "PrintBusyError";
  }
}

/** Runs `work` as the one print of this page; refuses while another one runs. */
export async function onePrint<T>(work: () => Promise<T>): Promise<T> {
  if (printing) throw new PrintBusyError();
  printing = true;
  try {
    return await work();
  } finally {
    printing = false;
  }
}

/** Opens the print dialog with `title` as the suggested file name; resolves once it closed. */
export async function openPrintDialog(
  title: string,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw abortReason(signal);
  const before = document.title;
  document.title = title;
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        window.removeEventListener("afterprint", done);
        signal?.removeEventListener("abort", stop);
        clearTimeout(cap);
      };
      const done = () => {
        finish();
        resolve();
      };
      const stop = () => {
        finish();
        reject(abortReason(signal!));
      };
      const cap = setTimeout(done, DIALOG_CAP);
      window.addEventListener("afterprint", done);
      signal?.addEventListener("abort", stop);
      // Chrome, Edge and Safari return once the dialog closes; others fire `afterprint`.
      window.print();
    });
  } finally {
    // Only the title this print set: the page may have named itself meanwhile.
    if (document.title === title) document.title = before;
  }
}
