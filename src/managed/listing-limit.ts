/**
 * A bound on how many folder listings run at once. Each listing is several requests (the two
 * authoring views and the library), and every request holds a server database connection while
 * it runs, so a page that wants many folders (Home's collections, the sidebar search, the
 * editor's component completions, a refresh after a move) asks for them a few at a time rather
 * than all at once. What the person asked for directly (opening a folder, Load more) waits only
 * for running listings, never behind background ones; a background listing that the person
 * then asks for moves to the front. React-free.
 */

export interface ListingLimit {
  /** Runs `task` once a slot is free; `key` names it for `promote`. */
  run<T>(
    task: () => Promise<T>,
    options?: { background?: boolean; key?: string },
  ): Promise<T>;
  /** A waiting background task with `key` goes before every other background task. */
  promote(key: string): void;
  /** How many tasks run (for tests). */
  running(): number;
  /** The keys of the waiting tasks, in the order they will start (for tests). */
  waiting(): readonly (string | undefined)[];
}

interface Waiting {
  key?: string;
  start: () => void;
}

export function createListingLimit(limit: number): ListingLimit {
  let active = 0;
  const urgent: Waiting[] = [];
  const background: Waiting[] = [];
  const pump = () => {
    while (active < limit) {
      const next = urgent.shift() ?? background.shift();
      if (!next) return;
      active += 1;
      next.start();
    }
  };
  return {
    run(task, { background: later = false, key } = {}) {
      return new Promise((resolve, reject) => {
        const start = () => {
          let running: ReturnType<typeof task>;
          try {
            running = task();
          } catch (error) {
            running = Promise.reject(error);
          }
          running.then(resolve, reject).finally(() => {
            active -= 1;
            pump();
          });
        };
        (later ? background : urgent).push({ key, start });
        pump();
      });
    },
    promote(key) {
      const at = background.findIndex((item) => item.key === key);
      if (at === -1) return;
      const [item] = background.splice(at, 1);
      urgent.push(item!);
      pump();
    },
    running: () => active,
    waiting: () => [...urgent, ...background].map((item) => item.key),
  };
}
