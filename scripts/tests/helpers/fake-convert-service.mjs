/**
 * DG-388: a loopback fake of the convert service (protocol v1, `docs/convert-protocol.md`), for
 * the DB suite `managed-file-import` and the hosted walk's `fileImportWalk`. `POST
 * /v1/conversions` with the bearer token answers by `mode`: `ok` (the fixed Markdown below, one
 * 1×1 PNG `p1`, a three-page report), `busy` (429 `busy`) or `encrypted` (422 `encrypted`).
 * Every conversion request is recorded with its authorization header and JSON body. Nothing
 * leaves 127.0.0.1.
 */
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}

/** A well-formed one-pixel PNG: the one picture the fake answers. */
export const FAKE_CONVERT_PICTURE = (() => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
})();

/**
 * The engine's Markdown: a title, two page-number lines ("1", "2": furniture on a three-page
 * file), the picture, a line that would read as a directive, and a second heading.
 */
export const FAKE_CONVERT_MARKDOWN = [
  "# Quarterly review",
  "",
  "Revenue grew in every region.",
  "",
  "1",
  "",
  "![Revenue chart](picture:p1)",
  "",
  "::note is the file's text",
  "",
  "2",
  "",
  "## Outlook",
  "",
  "Steady.",
  "",
].join("\n");

export const FAKE_CONVERT_ENGINE = Object.freeze({
  name: "fake-engine",
  version: "1.0.0",
});
export const FAKE_CONVERT_REPORT = Object.freeze({
  pages: 3,
  tables: 1,
  figures: 1,
  uncertainPages: [2],
});

/** Starts the fake on 127.0.0.1; `close()` stops it. */
export async function startFakeConvertService({ token }) {
  const state = { mode: "ok", requests: [], url: "", close: null };
  const server = createServer((req, res) => {
    const parts = [];
    req.on("data", (chunk) => parts.push(chunk));
    req.on("end", () => {
      const send = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const refuse = (status, code, retryable = false) =>
        send(status, { error: code, code, retryable });
      if (req.method === "GET" && req.url === "/healthz")
        return send(200, { status: "ok" });
      if (req.method !== "POST" || req.url !== "/v1/conversions")
        return refuse(404, "not-found");
      let body;
      try {
        body = JSON.parse(Buffer.concat(parts).toString());
      } catch {
        return refuse(400, "invalid-request");
      }
      state.requests.push({ authorization: req.headers.authorization, body });
      if (req.headers.authorization !== `Bearer ${token}`)
        return refuse(401, "unauthorized");
      if (state.mode === "busy") return refuse(429, "busy", true);
      if (state.mode === "encrypted") return refuse(422, "encrypted");
      send(200, {
        contractVersion: 1,
        jobId: body.jobId,
        sourceSha256: body.sha256,
        engine: FAKE_CONVERT_ENGINE,
        markdown: FAKE_CONVERT_MARKDOWN,
        pictures: [
          {
            id: "p1",
            mediaType: "image/png",
            contentBase64: FAKE_CONVERT_PICTURE.toString("base64"),
            width: 1,
            height: 1,
          },
        ],
        report: FAKE_CONVERT_REPORT,
        timings: { totalMs: 5 },
      });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.close = () => new Promise((resolve) => server.close(resolve));
  return state;
}
