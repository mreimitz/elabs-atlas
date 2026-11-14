/**
 * DG-283: the link layer's page-lifetime caches. One request per key, shared by every link on
 * the page that names it (a document linked ten times is read once), at most `concurrency` at a
 * time, and a bounded number of answers kept. A loader never rejects: it answers its own failure
 * value, so a refused or failed read is cached like an answer and not asked again on every hover.
 */
import { useEffect, useState } from "react";

export interface LinkCache<T> {
  /** The settled answer for `key`, if any (synchronous, so a cached card draws at once). */
  peek(key: string): T | undefined;
  /** The answer for `key`, asked once. */
  get(key: string): Promise<T>;
  /** Forget everything (tests, sign-out). */
  clear(): void;
}

export function createLinkCache<T>(
  load: (key: string) => Promise<T>,
  { limit = 200, concurrency = 4 } = {},
): LinkCache<T> {
  const pending = new Map<string, Promise<T>>();
  const settled = new Map<string, T>();
  const queue: (() => void)[] = [];
  let running = 0;
  let generation = 0;

  const next = () => {
    while (running < concurrency && queue.length > 0) queue.shift()!();
  };
  const run = (key: string) =>
    new Promise<T>((resolve) => {
      queue.push(() => {
        running += 1;
        void load(key).then(resolve, () => resolve(undefined as T));
      });
      next();
    }).finally(() => {
      running -= 1;
      next();
    });

  return {
    peek: (key) => settled.get(key),
    get(key) {
      if (settled.has(key)) return Promise.resolve(settled.get(key) as T);
      const known = pending.get(key);
      if (known) return known;
      const asked = generation;
      const promise = run(key).then((value) => {
        if (asked === generation) {
          pending.delete(key);
          settled.set(key, value);
          while (settled.size > limit)
            settled.delete(settled.keys().next().value as string);
        }
        return value;
      });
      pending.set(key, promise);
      return promise;
    },
    clear() {
      generation += 1;
      pending.clear();
      settled.clear();
    },
  };
}

/**
 * The answer for `key` from `cache`: `undefined` while asked (or while `key` is null, when
 * nothing is asked at all).
 */
export function useLinkCache<T>(
  cache: LinkCache<T>,
  key: string | null,
): T | undefined {
  const [answer, setAnswer] = useState<{ key: string; value: T } | null>(() =>
    key !== null && cache.peek(key) !== undefined
      ? { key, value: cache.peek(key) as T }
      : null,
  );
  useEffect(() => {
    if (key === null) return;
    const known = cache.peek(key);
    if (known !== undefined) {
      setAnswer({ key, value: known });
      return;
    }
    let live = true;
    void cache.get(key).then((value) => {
      if (live) setAnswer({ key, value });
    });
    return () => {
      live = false;
    };
  }, [cache, key]);
  return answer && answer.key === key ? answer.value : undefined;
}
