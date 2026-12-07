/**
 * A bounded least-recently-used map of immutable values, for what the server derives from
 * records that never change (a stored revision, a publication). A full map drops the entry that
 * was read or written longest ago.
 */
export function lru(limit) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    has: (key) => map.has(key),
    delete: (key) => map.delete(key),
    set(key, value) {
      map.set(key, value);
      if (map.size > limit) map.delete(map.keys().next().value);
    },
    clear: () => map.clear(),
  };
}
