/**
 * RS-31 probe (research evidence; run by hand, not part of any gate): which real outside pages
 * let another site frame them, and what else do they offer a preview?
 *
 * For each address it sends one GET with redirects followed, no cookies, and Atlas's link-info
 * user agent without the organization address. It reads the framing verdict with the shipped rule
 * (`frameableFrom` in `server/managed/link-info.mjs`), and scans the first 512 KB of HTML for an
 * oEmbed discovery link, Open Graph title/summary/picture, and how much readable text the server
 * sent (a page that needs scripts to show anything sends little).
 *
 * The sample: the outside hosts Atlas's own workspace and catalog link to most (AWS and Microsoft
 * documentation, RFC Editor, standards bodies), plus the kinds of page an architecture workspace
 * references (code hosts, wikis, design and whiteboard tools, video, vendor consoles).
 *
 * Writes JSON to RS31_PROBE_OUT (default: prints a table only).
 *   node planning/Research/RS-31-outside-pages-that-refuse-embedding/outputs/2026-11-19-framing-probe.mjs
 */
import { writeFile } from "node:fs/promises";
import { frameableFrom } from "../../../../server/managed/link-info.mjs";

const SAMPLE = [
  // Linked from Atlas's own workspace and catalog
  ["workspace", "https://docs.aws.amazon.com/rds/"],
  ["workspace", "https://docs.aws.amazon.com/general/latest/gr/sunset_services.html"],
  ["workspace", "https://learn.microsoft.com/en-us/azure/traffic-manager/"],
  ["workspace", "https://learn.microsoft.com/en-us/azure/app-service/manage-custom-dns-buy-domain"],
  ["workspace", "https://www.rfc-editor.org/rfc/rfc9110"],
  ["workspace", "https://aws.amazon.com/s3/"],
  ["workspace", "https://www.w3.org/TR/trace-context/"],
  ["workspace", "https://www.jsonrpc.org/specification"],
  ["workspace", "https://spec.graphql.org/"],
  ["workspace", "https://openid.net/specs/openid-connect-core-1_0.html"],
  ["workspace", "https://mqtt.org/"],
  ["workspace", "https://modelcontextprotocol.io/"],
  ["workspace", "https://kafka.apache.org/documentation/"],
  ["workspace", "https://iceberg.apache.org/"],
  ["workspace", "https://html.spec.whatwg.org/"],
  ["workspace", "https://grpc.io/"],
  // Documentation and reference
  ["docs", "https://cloud.google.com/run/docs"],
  ["docs", "https://kubernetes.io/docs/concepts/"],
  ["docs", "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Frame-Options"],
  ["docs", "https://en.wikipedia.org/wiki/Software_architecture"],
  ["docs", "https://www.postgresql.org/docs/current/index.html"],
  ["docs", "https://react.dev/"],
  ["docs", "https://docs.docker.com/"],
  ["docs", "https://c4model.com/"],
  ["docs", "https://martinfowler.com/architecture/"],
  ["docs", "https://stackoverflow.com/questions/tagged/architecture"],
  // Code hosts
  ["code", "https://github.com/nodejs/node"],
  ["code", "https://gitlab.com/gitlab-org/gitlab"],
  ["code", "https://www.npmjs.com/package/react"],
  // Work tools (public or sign-in pages)
  ["tools", "https://www.figma.com/community"],
  ["tools", "https://miro.com/"],
  ["tools", "https://www.notion.so/"],
  ["tools", "https://www.atlassian.com/software/confluence"],
  ["tools", "https://docs.google.com/document/u/0/"],
  ["tools", "https://portal.azure.com/"],
  ["tools", "https://console.aws.amazon.com/"],
  ["tools", "https://dev.azure.com/"],
  ["tools", "https://app.diagrams.net/"],
  ["tools", "https://www.linkedin.com/company/github"],
  // Video and media
  ["media", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
  ["media", "https://www.youtube.com/embed/dQw4w9WgXcQ"],
  ["media", "https://vimeo.com/76979871"],
  ["media", "https://www.loom.com/"],
  // News and blogs
  ["news", "https://medium.com/"],
  ["news", "https://www.infoq.com/architecture-design/"],
  ["news", "https://news.ycombinator.com/"],
  ["news", "https://www.theregister.com/"],
  ["news", "https://example.com/"],
];

const UA = "AtlasLinkPreview/1.0";
const MAX = 512 * 1024;

function reason(headers) {
  const xfo = headers["x-frame-options"]?.join(", ");
  const csp = (headers["content-security-policy"] ?? [])
    .flatMap((h) => h.split(";"))
    .map((d) => d.trim())
    .find((d) => d.toLowerCase().startsWith("frame-ancestors"));
  return [xfo && `X-Frame-Options: ${xfo}`, csp && csp.slice(0, 90)]
    .filter(Boolean)
    .join(" | ");
}

function scan(html) {
  const has = (re) => re.test(html);
  const text = html
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    oembed: has(/<link[^>]+type=["']application\/json\+oembed["']/i),
    ogTitle: has(/<meta[^>]+property=["']og:title["']/i) || has(/<title[^>]*>[^<]+/i),
    ogDescription:
      has(/<meta[^>]+property=["']og:description["']/i) ||
      has(/<meta[^>]+name=["']description["']/i),
    ogImage: has(/<meta[^>]+(property|name)=["'](og:image|twitter:image)[^"']*["']/i),
    textChars: text.length,
  };
}

async function probe([group, url]) {
  const row = { group, url };
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "text/html,*/*;q=0.5" },
      signal: AbortSignal.timeout(15000),
    });
    const headers = {};
    for (const [name, value] of response.headers)
      (headers[name] ??= []).push(value);
    row.status = response.status;
    row.finalHost = new URL(response.url).host;
    row.frameable = frameableFrom(headers);
    row.reason = reason(headers);
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("html")) {
      const body = Buffer.from(await response.arrayBuffer()).subarray(0, MAX);
      Object.assign(row, scan(body.toString("utf8")));
    }
  } catch (error) {
    row.error = error.cause?.code ?? error.name;
  }
  return row;
}

const rows = await Promise.all(SAMPLE.map(probe));
for (const row of rows)
  console.log(
    [
      row.group.padEnd(9),
      String(row.status ?? row.error).padEnd(5),
      row.frameable === undefined ? "?    " : row.frameable ? "FRAME" : "REFUS",
      row.oembed ? "oembed" : "      ",
      `${row.ogTitle ? "T" : "-"}${row.ogDescription ? "D" : "-"}${row.ogImage ? "I" : "-"}`,
      String(row.textChars ?? "").padStart(7),
      row.url,
      row.reason ? `[${row.reason}]` : "",
    ].join(" "),
  );
const answered = rows.filter((row) => row.frameable !== undefined);
const refused = answered.filter((row) => !row.frameable);
console.log(
  `\n${answered.length} answered, ${refused.length} refuse framing (${Math.round((100 * refused.length) / answered.length)} %)`,
);
if (process.env.RS31_PROBE_OUT)
  await writeFile(process.env.RS31_PROBE_OUT, JSON.stringify(rows, null, 2));
