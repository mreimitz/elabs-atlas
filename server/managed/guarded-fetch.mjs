import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import {
  checkedHostAddress,
  pinnedLookup,
  probeAddressPolicy,
  systemResolve,
} from "./address-guard.mjs";

// DG-64 S3a: the address-guarded network of the setup wizard's connection
// tests and (DG-521) of the sign-in engine's single sign-on requests
// (sso-network.mjs). Moved out of setup-probes.mjs, which re-exports both.

/** A request to a host outside a provider's own, or an oversized answer. */
export class ProbeLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProbeLimitError";
  }
}

/**
 * The connection tests' sign-in network (DG-64 S3a): a fetch over node's
 * http(s) that resolves the host with `resolve`, refuses it as a whole when
 * `allowed` refuses any of its addresses (AddressRefusedError) and connects
 * to the checked address only (pinnedLookup). No connection reuse, no
 * redirect (a 3xx with a location is a ProbeLimitError), no compression
 * (`identity` only). `request` is `{ "http:": fn, "https:": fn }` with the
 * `http.request` signature.
 */
export function guardedFetch({
  resolve = systemResolve,
  request = { "http:": httpRequest, "https:": httpsRequest },
  allowed = probeAddressPolicy(),
} = {}) {
  return async (href, init = {}) => {
    const url = new URL(href);
    const send = request[url.protocol];
    if (typeof send !== "function") throw new ProbeLimitError("refused-scheme");
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const target = await Promise.race([
      checkedHostAddress(host, { resolve, allowed }),
      ...(signal
        ? [
            new Promise((_, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason), {
                once: true,
              }),
            ),
          ]
        : []),
    ]);
    const headers = Object.fromEntries(new Headers(init.headers ?? {}));
    let body = init.body ?? undefined;
    if (body instanceof URLSearchParams) {
      headers["content-type"] ??=
        "application/x-www-form-urlencoded;charset=UTF-8";
      body = body.toString();
    } else if (body instanceof ArrayBuffer) body = Buffer.from(body);
    else if (
      body !== undefined &&
      typeof body !== "string" &&
      !(body instanceof Uint8Array)
    )
      throw new TypeError("Unsupported request body.");
    if (body !== undefined)
      headers["content-length"] = String(Buffer.byteLength(body));
    headers["accept-encoding"] = "identity";
    const method = (init.method ?? "GET").toUpperCase();
    return new Promise((done, fail) => {
      const req = send(
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || (url.protocol === "https:" ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method,
          headers,
          agent: false,
          signal,
          lookup: pinnedLookup(target.address, target.family),
          ...(isIP(host) ? {} : { servername: host }),
          maxHeaderSize: 16384,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          const encoding = String(response.headers["content-encoding"] ?? "")
            .trim()
            .toLowerCase();
          const refuse = (reason) => {
            response.destroy();
            fail(new ProbeLimitError(reason));
          };
          if (status >= 300 && status < 400 && response.headers.location)
            return refuse("redirect");
          if (status < 200 || status > 599) return refuse("status");
          if (encoding && encoding !== "identity") return refuse("encoding");
          const answer = new Headers();
          for (const [name, value] of Object.entries(response.headers))
            for (const one of [value].flat())
              if (typeof one === "string") answer.append(name, one);
          const empty = method === "HEAD" || [204, 205, 304].includes(status);
          if (empty) response.resume();
          done(
            new Response(empty ? null : Readable.toWeb(response), {
              status,
              headers: answer,
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  };
}
