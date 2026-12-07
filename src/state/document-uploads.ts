/**
 * DG-536: files on their way into an open document, for the guards that ask about unsaved changes.
 * Such a file is in no text yet, so the save state (`external-documents.ts`) does not know it. The
 * editor that sends it registers here; Done, closing the tab, leaving the page and closing the
 * browser tab read it. React free, and asked when a guard runs: the editor shows the state itself.
 */
export interface DocumentUploads {
  /** Sending, held until there is a connection, or nothing on its way. */
  pending(): "sending" | "waiting" | null;
  /** How many files that is, for the question a guard asks; 0 only with nothing on its way. */
  count(): number;
  /** Changes with every sign of life: a file added, a part of one sent, one that arrived. */
  steps(): number;
  /** How many have failed so far. Only ever grows, so a guard can tell that one failed meanwhile. */
  failures(): number;
  /** The person chose to leave without them: every one stops and nothing arrives. */
  stop(): void;
}

const registered = new Map<string, DocumentUploads>();

/** `path`'s uploads, until the returned function is called. */
export function registerDocumentUploads(
  path: string,
  uploads: DocumentUploads,
): () => void {
  registered.set(path, uploads);
  return () => {
    if (registered.get(path) === uploads) registered.delete(path);
  };
}

const of = (path: string | null) =>
  path === null ? undefined : registered.get(path);

export const uploadsPending = (path: string | null) =>
  of(path)?.pending() ?? null;

export const uploadCount = (path: string | null) => of(path)?.count() ?? 0;

export const uploadSteps = (path: string | null) => of(path)?.steps() ?? 0;

export const uploadFailures = (path: string | null) =>
  of(path)?.failures() ?? 0;

export function stopUploads(path: string): void {
  of(path)?.stop();
}

/** Whether any open document has files on their way (closing the browser tab). */
export const anyUploadsPending = () =>
  [...registered.values()].some((uploads) => uploads.pending() !== null);
