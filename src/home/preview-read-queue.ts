/** Bound the local card read/preload workload without coupling it to managed APIs. */
export function createPreviewReadQueue(limit = 3) {
  let active = 0;
  const pending: Array<() => void> = [];
  function drain() {
    while (active < limit && pending.length) pending.shift()!();
  }
  return function queue<T>(
    work: () => Promise<T>,
    isCurrent: () => boolean,
  ): Promise<T | null> {
    return new Promise((resolve, reject) => {
      pending.push(() => {
        if (!isCurrent()) {
          resolve(null);
          return;
        }
        active++;
        void Promise.resolve()
          .then(work)
          .then(resolve, reject)
          .finally(() => {
            active--;
            drain();
          });
      });
      drain();
    });
  };
}

export const queuePreviewRead = createPreviewReadQueue();
