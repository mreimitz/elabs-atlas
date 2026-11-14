/** Real adapters implement health({signal}) -> Promise<boolean>. No credential/env shortcuts. */
export async function servicesReady(dependencies, timeoutMs = 1000) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });
  try {
    const probes = Promise.all(
      ["identity", "policy", "store"].map(async (name) => {
        const adapter = dependencies[name];
        if (typeof adapter?.health !== "function") return false;
        try {
          return (await adapter.health({ signal: controller.signal })) === true;
        } catch {
          return false;
        }
      }),
    ).then((results) => results.every(Boolean));
    return await Promise.race([probes, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
