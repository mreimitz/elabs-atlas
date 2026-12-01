import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import SMTPConnection from "nodemailer/lib/smtp-connection";

/**
 * DG-64 S3a: for a test that builds a service with its default connection
 * tests (no `probes` seam), replaces every way out of the process those
 * tests have with a recorder that refuses: the global `fetch` (the probes
 * before the address guard), `http.request` and `https.request` (the
 * guarded fetch, which imports them by name, hence the ESM sync) and
 * nodemailer's SMTP connect. Nothing reaches DNS or a network, with or
 * without the guard; `reached` lists what would have. Restored after `t`.
 */
export function blockOutboundNetwork(t) {
  const reached = [];
  const refused = (code) =>
    Object.assign(new Error("connect refused (test: no network)"), { code });
  t.mock.method(globalThis, "fetch", async (url) => {
    reached.push({ via: "global fetch", target: String(url) });
    throw new TypeError("fetch failed (test: no network)");
  });
  const request = (via) => (options) => {
    reached.push({
      via,
      target:
        typeof options === "string" || options instanceof URL
          ? String(options)
          : (options?.hostname ?? options?.host),
    });
    const req = new EventEmitter();
    req.write = () => true;
    req.setTimeout = () => req;
    req.destroy = () => req;
    req.end = () =>
      setImmediate(() => req.emit("error", refused("ECONNREFUSED")));
    return req;
  };
  t.mock.method(http, "request", request("http.request"));
  t.mock.method(https, "request", request("https.request"));
  t.mock.method(SMTPConnection.prototype, "connect", function () {
    reached.push({ via: "smtp", target: this.options?.host });
    setImmediate(() => this.emit("error", refused("ECONNECTION")));
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return reached;
}
