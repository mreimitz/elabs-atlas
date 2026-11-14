/**
 * DG-308: a tiny GitHub REST API on 127.0.0.1 for the hosted walk's feedback step. The managed
 * server the walk starts files feedback here (`ATLAS_FEEDBACK_GITHUB_API_URL`, which accepts only
 * a loopback http origin), so the walk can read exactly what Atlas sent GitHub: every request is
 * recorded with its method, path, query, Authorization header and JSON body.
 *
 * It answers what the filing worker and the settings test call: the repository (default branch
 * `main`), branch lookups and creation, contents PUT (201; 422 for the settings test's empty
 * probe) and GET, labels (missing until created), issues POST (201 with a number and the
 * `https://github.com/<repo>/issues/<n>` link), one issue's state and the issue list. Anything
 * else is 404. Nothing leaves the machine.
 */
import { createServer } from "node:http";

const MAIN_SHA = "0123456789abcdef0123456789abcdef01234567";

export async function startFakeGitHub() {
  const requests = [];
  const branches = new Map();
  const files = new Map();
  const labels = new Set();
  const issues = [];

  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url, "http://127.0.0.1");
      const text = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      const entry = {
        method: request.method,
        path: decodeURIComponent(url.pathname),
        search: url.search,
        authorization: request.headers.authorization ?? null,
        body,
        at: Date.now(),
      };
      requests.push(entry);
      const [status, data] = answer(entry);
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(data === undefined ? "" : JSON.stringify(data));
    });
  });

  function answer({ method, path, body }) {
    const repo = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!repo) return [404, { message: "Not Found" }];
    const repository = `${repo[1]}/${repo[2]}`;
    const rest = repo[3] ?? "";
    const branchesOf = () => {
      if (!branches.has(repository))
        branches.set(repository, new Map([["main", MAIN_SHA]]));
      return branches.get(repository);
    };
    if (rest === "" && method === "GET")
      return [
        200,
        {
          full_name: repository,
          default_branch: "main",
          has_issues: true,
          permissions: { push: true },
        },
      ];
    const ref = /^\/git\/ref\/heads\/(.+)$/.exec(rest);
    if (ref && method === "GET") {
      const sha = branchesOf().get(ref[1]);
      return sha
        ? [200, { ref: `refs/heads/${ref[1]}`, object: { sha } }]
        : [404, { message: "Not Found" }];
    }
    if (rest === "/git/refs" && method === "POST") {
      const name = String(body?.ref ?? "").replace(/^refs\/heads\//, "");
      if (!name || branchesOf().has(name))
        return [422, { message: "Reference already exists" }];
      branchesOf().set(name, body.sha);
      return [201, { ref: body.ref, object: { sha: body.sha } }];
    }
    const contents = /^\/contents\/(.+)$/.exec(rest);
    if (contents && method === "PUT") {
      if (!body?.content || !body?.message)
        return [422, { message: "Invalid request." }];
      const key = `${repository}:${body.branch}:${contents[1]}`;
      if (files.has(key)) return [422, { message: "sha wasn't supplied." }];
      files.set(key, body.content);
      return [201, { content: { path: contents[1] } }];
    }
    if (contents && method === "GET")
      return [...files.keys()].some((key) => key.endsWith(`:${contents[1]}`))
        ? [200, { path: contents[1] }]
        : [404, { message: "Not Found" }];
    const label = /^\/labels\/(.+)$/.exec(rest);
    if (label && method === "GET")
      return labels.has(`${repository}:${label[1]}`)
        ? [200, { name: label[1] }]
        : [404, { message: "Not Found" }];
    if (rest === "/labels" && method === "POST") {
      if (!body?.name) return [422, { message: "Validation Failed" }];
      if (labels.has(`${repository}:${body.name}`))
        return [422, { message: "already_exists" }];
      labels.add(`${repository}:${body.name}`);
      return [201, { name: body.name }];
    }
    if (rest === "/issues" && method === "POST") {
      if (!body?.title) return [422, { message: "Validation Failed" }];
      const number = issues.length + 1;
      const issue = {
        number,
        html_url: `https://github.com/${repository}/issues/${number}`,
        state: "open",
        title: body.title,
        body: body.body,
        labels: (body.labels ?? []).map((name) => ({ name })),
      };
      issues.push(issue);
      return [201, issue];
    }
    if (rest === "/issues" && method === "GET") return [200, issues];
    const issue = /^\/issues\/(\d+)$/.exec(rest);
    if (issue && method === "GET") {
      const found = issues.find((item) => item.number === Number(issue[1]));
      return found ? [200, found] : [404, { message: "Not Found" }];
    }
    return [404, { message: "Not Found" }];
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  // The walk's own exit must never wait for this server.
  server.unref();
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
