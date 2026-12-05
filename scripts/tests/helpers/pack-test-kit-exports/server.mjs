// Export pin (scripts/tests/pack-test-kit-exports.test.mjs) of test-kit/server.mjs, the pack
// server. testServer's `{ id, env }` argument and runCheckModule: scripts/tests/pack-test-kit-server.test.mjs.
export default {
  module: "test-kit/server.mjs",
  docs: "Pack server",
  names: {
    testServer: "available",
    runCheckModule: "available",
  },
};
