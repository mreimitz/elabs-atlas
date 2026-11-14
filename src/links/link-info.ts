/**
 * DG-283: an outside link's card details from the server's guarded page fetch,
 * `GET /api/v1/link-info?url=<absolute http(s) address>` (signed-in users only; the server blocks
 * private and internal addresses, caps time and size, caches and rate-limits). The answer is
 * read as data, field by field: a value of the wrong type is dropped, never shown. Any refusal
 * (400, 401, 429), a network failure or an answer that is not the contract's shape is one
 * `failed` result: the card then shows the site and the address. Asked at most once per address
 * per page (`link-cache.ts`).
 */
import { createLinkCache, useLinkCache } from "./link-cache";

export const LINK_INFO_PATH = "/api/v1/link-info";

export interface LinkInfo {
  url: string;
  domain: string;
  title: string | null;
  description: string | null;
  /** An `https:` picture address, else null (the page's Content-Security-Policy allows no other). */
  image: string | null;
  siteName: string | null;
  /** Whether the site allows framing: false refuses, null is unknown (try, with a timeout). */
  frameable: boolean | null;
}

export type LinkInfoResult =
  { status: "ready"; info: LinkInfo } | { status: "failed" };

const text = (value: unknown, max = 2000): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, max)
    : null;

function httpsImage(value: unknown): string | null {
  const address = text(value, 4000);
  if (!address) return null;
  try {
    return new URL(address).protocol === "https:" ? address : null;
  } catch {
    return null;
  }
}

/** The contract's `LinkInfo` from an answer body, or null when it is not that shape. */
export function parseLinkInfo(value: unknown): LinkInfo | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const url = text(v.url, 4000);
  const domain = text(v.domain, 300);
  if (!url || !domain) return null;
  return {
    url,
    domain,
    title: text(v.title, 300),
    description: text(v.description),
    image: httpsImage(v.image),
    siteName: text(v.siteName, 300),
    frameable: typeof v.frameable === "boolean" ? v.frameable : null,
  };
}

/** One server read; never rejects. */
export async function fetchLinkInfo(
  url: string,
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<LinkInfoResult> {
  try {
    const response = await fetcher(
      `${LINK_INFO_PATH}?url=${encodeURIComponent(url)}`,
      {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      },
    );
    if (response.status !== 200) return { status: "failed" };
    const info = parseLinkInfo(await response.json());
    return info ? { status: "ready", info } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

const cache = createLinkCache<LinkInfoResult>((url) => fetchLinkInfo(url));

/** The cached server read for `url` (asked once per page). */
export const linkInfo = (url: string): Promise<LinkInfoResult> =>
  cache.get(url);

/** `url`'s details: `undefined` while asked or while `url` is null (nothing asked). */
export function useLinkInfo(url: string | null): LinkInfoResult | undefined {
  return useLinkCache(cache, url);
}

/** Test seam: forget every cached read. */
export function clearLinkInfoCache(): void {
  cache.clear();
}
