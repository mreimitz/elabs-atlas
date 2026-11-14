// The hosted server's security headers (`server/managed/http.mjs`), read from its source so the
// print probe serves its page under exactly the policy production sends.
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../../../server/managed/http.mjs", import.meta.url),
  "utf8",
);
const policy = source.match(/"Content-Security-Policy":\s*"([^"]+)"/)?.[1];
if (!policy)
  throw new Error("no Content-Security-Policy in server/managed/http.mjs");
export const SECURITY_HEADERS_FOR_PROBE = { "Content-Security-Policy": policy };
