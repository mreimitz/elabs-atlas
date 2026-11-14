/**
 * DG-308: the GitHub REST calls that file user feedback, over an injectable
 * `fetch` (production: the global one).
 *
 * The API base is `https://api.github.com` unless the deployment sets
 * `ATLAS_FEEDBACK_GITHUB_API_URL`, which exists for tests only and accepts
 * nothing but a loopback `http://` address (127.0.0.1, localhost, [::1]) or
 * the default itself: the token is sent to that base, so it can never be
 * pointed at another host.
 *
 * Every call has its own timeout. Failures become a `GitHubError` whose
 * `code` and `message` are fixed texts chosen here: never the response body,
 * a header, the URL or the token. The token is only ever placed in the
 * Authorization header of a request to the base.
 */
export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_API_ENVIRONMENT = "ATLAS_FEEDBACK_GITHUB_API_URL";
/** The side branch screenshots are committed to (owner decision 2026-11-01). */
export const FEEDBACK_BRANCH = "atlas-feedback";
export const FEEDBACK_LABEL = "atlas-feedback";
export const KIND_LABELS = Object.freeze({
  bug: "bug",
  feature: "enhancement",
});
const LABEL_STYLE = Object.freeze({
  bug: { color: "d73a4a", description: "Something isn't working" },
  enhancement: { color: "a2eeef", description: "New feature or request" },
  "atlas-feedback": {
    color: "006b75",
    description: "Sent from Atlas with the in-app feedback button",
  },
});
/** Default per-call timeouts (milliseconds). */
export const GITHUB_TIMEOUTS = Object.freeze({
  call: 10_000,
  upload: 30_000,
  status: 3_000,
});
const REPOSITORY = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const SAFE = Object.freeze({
  "bad-credentials": "GitHub refused the token.",
  forbidden: "The token may not do this in the repository.",
  "not-found":
    "The repository or branch was not found, or the token cannot see it.",
  "rate-limited": "GitHub's rate limit was reached.",
  validation: "GitHub refused the request.",
  timeout: "GitHub did not answer in time.",
  network: "GitHub could not be reached.",
  unavailable: "GitHub is unavailable.",
  "unexpected-response": "GitHub sent an unexpected answer.",
});

export class GitHubError extends Error {
  constructor(code, status = null) {
    super(SAFE[code] ?? SAFE.unavailable);
    this.name = "GitHubError";
    this.code = Object.hasOwn(SAFE, code) ? code : "unavailable";
    this.status = status;
  }
}

/** Whether `name` is a repository `owner/name` as GitHub allows it. */
export function validRepository(name) {
  return (
    typeof name === "string" &&
    REPOSITORY.test(name) &&
    !name.endsWith(".git") &&
    ![".", ".."].includes(name.split("/")[1])
  );
}

/**
 * The API base for `text` (the environment value, null for unset): the
 * default, or a loopback http URL without credentials, path, query or
 * fragment. Anything else throws.
 */
export function githubApiBase(text) {
  if (text === null || text === undefined || text === "")
    return GITHUB_API_BASE;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("Invalid GitHub API base.");
  }
  const origin = `${url.protocol}//${url.host}`;
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new Error("Invalid GitHub API base.");
  if (origin === GITHUB_API_BASE) return GITHUB_API_BASE;
  if (
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    return origin;
  throw new Error("Invalid GitHub API base.");
}

const segment = (text) => encodeURIComponent(text);
const repoPath = (repository) => {
  if (!validRepository(repository)) throw new GitHubError("validation");
  const [owner, name] = repository.split("/");
  return `/repos/${segment(owner)}/${segment(name)}`;
};
const contentsPath = (path) => path.split("/").map(segment).join("/");

/**
 * `createGitHubClient({fetch, base, timeouts})` → the calls the filing
 * worker and the settings test make. Each takes `{repository, token}`.
 */
export function createGitHubClient({
  fetch: fetchImpl = globalThis.fetch,
  base = GITHUB_API_BASE,
  timeouts = GITHUB_TIMEOUTS,
} = {}) {
  if (typeof fetchImpl !== "function")
    throw new Error("The GitHub client needs fetch.");
  const apiBase = githubApiBase(base);
  const limits = { ...GITHUB_TIMEOUTS, ...timeouts };

  async function call(
    { token, method = "GET", path, body, timeout = limits.call },
    accept = [200],
  ) {
    if (typeof token !== "string" || !token)
      throw new GitHubError("validation");
    let response;
    try {
      response = await fetchImpl(`${apiBase}${path}`, {
        method,
        redirect: "error",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "atlas-feedback",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new GitHubError(
        error?.name === "TimeoutError" || error?.name === "AbortError"
          ? "timeout"
          : "network",
      );
    }
    const status = response.status;
    let data = null;
    try {
      const text = await response.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (accept.includes(status)) return { status, data };
    throw statusError(status, response);
  }

  function statusError(status, response) {
    if (status === 401) return new GitHubError("bad-credentials", status);
    if (
      status === 429 ||
      (status === 403 &&
        response.headers?.get?.("x-ratelimit-remaining") === "0")
    )
      return new GitHubError("rate-limited", status);
    if (status === 403) return new GitHubError("forbidden", status);
    if (status === 404) return new GitHubError("not-found", status);
    if (status === 409 || status === 422)
      return new GitHubError("validation", status);
    return new GitHubError("unavailable", status);
  }
  const object = (data) => {
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new GitHubError("unexpected-response");
    return data;
  };

  /** `{defaultBranch, permissions}` of the repository. */
  async function readRepository({ repository, token }) {
    const data = object(
      (await call({ token, path: repoPath(repository) })).data,
    );
    if (typeof data.default_branch !== "string" || !data.default_branch)
      throw new GitHubError("unexpected-response");
    return { defaultBranch: data.default_branch, hasIssues: data.has_issues };
  }

  /** The commit SHA a branch points at, or null when it does not exist. */
  async function branchHead({ repository, token, branch }) {
    const { status, data } = await call(
      {
        token,
        path: `${repoPath(repository)}/git/ref/heads/${contentsPath(branch)}`,
      },
      [200, 404],
    );
    if (status === 404) return null;
    const sha = object(data).object?.sha;
    if (typeof sha !== "string" || !/^[0-9a-f]{40,64}$/.test(sha))
      throw new GitHubError("unexpected-response");
    return sha;
  }

  /**
   * Makes sure `atlas-feedback` exists, created from the default branch's
   * head when missing. Another worker creating it at the same time (422) is
   * success.
   */
  async function ensureBranch({ repository, token }) {
    if (await branchHead({ repository, token, branch: FEEDBACK_BRANCH }))
      return { created: false };
    const { defaultBranch } = await readRepository({ repository, token });
    const sha = await branchHead({ repository, token, branch: defaultBranch });
    if (!sha) throw new GitHubError("not-found");
    const { status } = await call(
      {
        token,
        method: "POST",
        path: `${repoPath(repository)}/git/refs`,
        body: { ref: `refs/heads/${FEEDBACK_BRANCH}`, sha },
      },
      [201, 422],
    );
    if (
      status === 422 &&
      !(await branchHead({ repository, token, branch: FEEDBACK_BRANCH }))
    )
      throw new GitHubError("validation", 422);
    return { created: status === 201 };
  }

  /**
   * Commits `bytes` at `path` on the feedback branch. A file already there
   * (an earlier attempt committed it but its answer was lost) is success:
   * the path names the submission, so it can only be this screenshot.
   */
  async function putScreenshot({ repository, token, path, bytes, message }) {
    const { status } = await call(
      {
        token,
        method: "PUT",
        path: `${repoPath(repository)}/contents/${contentsPath(path)}`,
        body: {
          message,
          content: Buffer.from(bytes).toString("base64"),
          branch: FEEDBACK_BRANCH,
        },
        timeout: limits.upload,
      },
      [200, 201, 409, 422],
    );
    if (status === 200 || status === 201) return { committed: true };
    const existing = await call(
      {
        token,
        path: `${repoPath(repository)}/contents/${contentsPath(path)}?ref=${FEEDBACK_BRANCH}`,
      },
      [200, 404],
    );
    if (existing.status === 200) return { committed: false };
    throw new GitHubError("validation", status);
  }

  /**
   * Creates the labels the issue carries when they are missing (Issues
   * write covers labels). A label created at the same time elsewhere (422)
   * is success. `known` caches labels already seen per repository.
   */
  const known = new Map();
  async function ensureLabels({ repository, token, labels }) {
    const seen = known.get(repository) ?? new Set();
    for (const name of labels) {
      if (seen.has(name)) continue;
      const found = await call(
        {
          token,
          path: `${repoPath(repository)}/labels/${segment(name)}`,
        },
        [200, 404],
      );
      if (found.status === 404)
        await call(
          {
            token,
            method: "POST",
            path: `${repoPath(repository)}/labels`,
            body: { name, ...LABEL_STYLE[name] },
          },
          [201, 422],
        );
      seen.add(name);
    }
    known.set(repository, seen);
  }

  /** Creates the issue; `{number, url}`. */
  async function createIssue({ repository, token, title, body, labels }) {
    const data = object(
      (
        await call(
          {
            token,
            method: "POST",
            path: `${repoPath(repository)}/issues`,
            body: { title, body, labels },
          },
          [201],
        )
      ).data,
    );
    return issueOf(data);
  }
  function issueOf(data) {
    if (
      !Number.isSafeInteger(data.number) ||
      data.number < 1 ||
      typeof data.html_url !== "string" ||
      !data.html_url.startsWith("https://") ||
      data.html_url.length > 400
    )
      throw new GitHubError("unexpected-response");
    return { number: data.number, url: data.html_url };
  }

  /**
   * An issue an earlier attempt created whose answer was lost: the newest
   * `atlas-feedback` issue updated since `since` whose body carries
   * `marker`. Null when there is none.
   */
  async function findIssue({ repository, token, marker, since }) {
    const query = new URLSearchParams({
      labels: FEEDBACK_LABEL,
      state: "all",
      since: new Date(since).toISOString(),
      per_page: "100",
    });
    const { data } = await call({
      token,
      path: `${repoPath(repository)}/issues?${query}`,
    });
    if (!Array.isArray(data)) throw new GitHubError("unexpected-response");
    const found = data.find(
      (item) =>
        item &&
        typeof item.body === "string" &&
        item.body.includes(marker) &&
        !item.pull_request,
    );
    return found ? issueOf(found) : null;
  }

  /** `"open"` or `"closed"`. */
  async function issueState({ repository, token, number, timeout }) {
    if (!Number.isSafeInteger(number) || number < 1)
      throw new GitHubError("validation");
    const data = object(
      (
        await call({
          token,
          path: `${repoPath(repository)}/issues/${number}`,
          timeout: timeout ?? limits.status,
        })
      ).data,
    );
    if (!["open", "closed"].includes(data.state))
      throw new GitHubError("unexpected-response");
    return data.state;
  }

  /**
   * The settings test, writing nothing: reads the repository, then probes
   * Issues and Contents write with a deliberately empty request each. GitHub
   * checks permission before it validates a body, so an authorized token
   * gets 422 and an unauthorized one 403 or 404; neither creates anything.
   */
  async function test({ repository, token }) {
    try {
      const info = await readRepository({ repository, token });
      const probe = async (method, path) => {
        try {
          await call({ token, method, path, body: {} }, [422]);
          return true;
        } catch (error) {
          if (error instanceof GitHubError && [403, 404].includes(error.status))
            return false;
          throw error;
        }
      };
      const canWriteIssues =
        info.hasIssues !== false &&
        (await probe("POST", `${repoPath(repository)}/labels`));
      const canWriteContents = await probe(
        "PUT",
        `${repoPath(repository)}/contents/feedback/.atlas-permission-check`,
      );
      const problem = !canWriteIssues
        ? info.hasIssues === false
          ? "Issues are turned off in the repository."
          : "The token cannot create issues in the repository."
        : !canWriteContents
          ? "The token cannot commit screenshots to the repository."
          : null;
      return {
        ok: problem === null,
        problem,
        canWriteIssues,
        canWriteContents,
      };
    } catch (error) {
      const safe =
        error instanceof GitHubError ? error : new GitHubError("unavailable");
      return {
        ok: false,
        problem: safe.message,
        canWriteIssues: false,
        canWriteContents: false,
      };
    }
  }

  return Object.freeze({
    repository: readRepository,
    ensureBranch,
    putScreenshot,
    ensureLabels,
    createIssue,
    findIssue,
    issueState,
    test,
  });
}
