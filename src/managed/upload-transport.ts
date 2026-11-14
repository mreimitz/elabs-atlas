/**
 * DG-157: the transport behind a picture upload. `fetch` cannot report how much of a request body
 * has been sent, so the browser default uses `XMLHttpRequest` (upload progress, cancellation).
 * Where `XMLHttpRequest` does not exist (Node tests) it falls back to the client's fetcher, without
 * progress. React-free; it knows nothing of CSRF, retries or error codes: the client owns those.
 */

export interface UploadRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: FormData;
  signal?: AbortSignal;
  /** Bytes of the request body sent so far, and the total when known. */
  onProgress?: (sent: number, total: number) => void;
}

export interface UploadResponse {
  status: number;
  headers: { get(name: string): string | null };
  text: string;
}

export type UploadTransport = (
  request: UploadRequest,
) => Promise<UploadResponse>;

/** The sentence for a dropped or timed-out upload (the client maps it to its `network` code). */
export const UPLOAD_NETWORK_MESSAGE =
  "The upload took too long or the connection dropped.";

/** No answer arrived: a network error, a timeout or a dropped connection. Never an abort. */
export class UploadNetworkError extends Error {
  constructor() {
    super(UPLOAD_NETWORK_MESSAGE);
    this.name = "UploadNetworkError";
  }
}

function abortError(): DOMException {
  return new DOMException("The upload was cancelled.", "AbortError");
}

/** Response headers from `getAllResponseHeaders()` as a case-insensitive lookup. */
function parseHeaders(raw: string): { get(name: string): string | null } {
  const map = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      map.set(
        line.slice(0, at).trim().toLowerCase(),
        line.slice(at + 1).trim(),
      );
  }
  return { get: (name) => map.get(name.toLowerCase()) ?? null };
}

function xhrTransport(request: UploadRequest): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const { signal } = request;
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      settle();
    };
    function onAbort() {
      finish(() => {
        // No further progress after a cancel.
        xhr.upload.onprogress = null;
        xhr.abort();
        reject(abortError());
      });
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.open(request.method, request.url, true);
    // Same-origin only: the session cookie is sent without `withCredentials`, matching the
    // client's `credentials: "same-origin"`.
    for (const [name, value] of Object.entries(request.headers))
      xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (settled) return;
      request.onProgress?.(
        event.loaded,
        event.lengthComputable ? event.total : 0,
      );
    };
    xhr.onload = () =>
      finish(() =>
        resolve({
          status: xhr.status,
          headers: parseHeaders(xhr.getAllResponseHeaders()),
          text: typeof xhr.responseText === "string" ? xhr.responseText : "",
        }),
      );
    const dropped = () => finish(() => reject(new UploadNetworkError()));
    xhr.onerror = dropped;
    xhr.ontimeout = dropped;
    xhr.onabort = dropped; // an abort the signal did not cause
    xhr.send(request.body);
  });
}

async function fetchTransport(
  fetcher: typeof fetch,
  request: UploadRequest,
): Promise<UploadResponse> {
  let response: Response;
  try {
    response = await fetcher(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      cache: "no-store",
      credentials: "same-origin",
      signal: request.signal,
    });
  } catch (error) {
    if (
      request.signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    )
      throw abortError();
    throw new UploadNetworkError();
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    if (request.signal?.aborted) throw abortError();
    throw new UploadNetworkError();
  }
  return { status: response.status, headers: response.headers, text };
}

/** `XMLHttpRequest` in a browser, else the given fetcher (no progress). */
export function defaultUploadTransport(
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): UploadTransport {
  return (request) =>
    typeof XMLHttpRequest === "function"
      ? xhrTransport(request)
      : fetchTransport(fetcher, request);
}
