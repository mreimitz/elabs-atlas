import { problem, repository } from "./config.mjs";
export function versionParts(value) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(
    value ?? "",
  );
  return match ? match.slice(1).map(BigInt) : null;
}
export function newer(candidate, current) {
  const next = versionParts(candidate);
  const old = versionParts(current);
  if (!next) return false;
  if (current === "local" || current === null) return true;
  if (!old) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== old[i]) return next[i] > old[i];
  }
  return false;
}
export async function githubJson(path, credential, fetcher = fetch) {
  const response = await fetcher(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw problem("github-unreachable", 502);
  });
  if (!response.ok)
    throw problem(
      response.status === 404
        ? "repository-or-release-not-found"
        : response.status === 401 || response.status === 403
          ? "github-access-denied"
          : "github-request-failed",
      502,
    );
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 2 * 1024 * 1024) throw problem("github-response-too-large", 502);
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(body);
  } catch {
    throw problem("github-response-invalid", 502);
  }
}
export async function checkRelease(config, current, fetcher = fetch) {
  repository(config.repository);
  let release;
  try {
    release = await githubJson(
      `/repos/${config.repository}/releases/latest`,
      config.token,
      fetcher,
    );
  } catch (error) {
    if (error.code !== "repository-or-release-not-found") throw error;
    // GitHub also returns 404 for an inaccessible private repository. Only a
    // successful repository read establishes the ordinary no-stable-release case.
    await githubJson(`/repos/${config.repository}`, config.token, fetcher);
    return { availableVersion: null, releaseUrl: null };
  }
  if (release.draft || release.prerelease || !versionParts(release.tag_name))
    throw problem("stable-release-invalid", 502);
  return {
    availableVersion: newer(release.tag_name, current)
      ? release.tag_name
      : null,
    releaseUrl: `https://github.com/${config.repository}/releases/tag/${encodeURIComponent(release.tag_name)}`,
  };
}
