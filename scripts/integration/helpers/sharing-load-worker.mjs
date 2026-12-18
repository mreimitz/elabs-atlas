// DG-582: a second (third, ...) server process for the sharing load harness (sharing-load.mjs,
// `forkLoadNode`). It opens its own store, pool and composed services against the same database
// and answers the parent's calls over the IPC channel. It ends when the parent asks, or when the
// parent goes away.
import { openLoadNode } from "./sharing-load.mjs";

let node = null;
let closed = false;
const serialize = (error) => ({
  message: String(error?.message ?? error),
  code: error?.code,
  stage: error?.stage,
});
process.on("disconnect", async () => {
  // The parent ended without closing this process: close what it opened and leave.
  if (closed) process.exit(0);
  await node?.close().catch(() => {});
  process.exit(1);
});
process.on("message", async ({ id, op, args }) => {
  try {
    let value;
    if (op === "open") {
      node = await openLoadNode(args);
    } else if (op === "use") {
      value = await node.use(args.fixture, args.opts);
    } else if (op === "close") {
      await node?.close();
      node = null;
      closed = true;
      process.send({ id, ok: true }, () => process.disconnect());
      return;
    } else if (["seed", "start", "stop", "share", "aloneCost"].includes(op)) {
      value = await node[op](args);
    } else throw new Error(`unknown load worker call ${op}`);
    process.send({ id, ok: true, value });
  } catch (error) {
    process.send({ id, ok: false, error: serialize(error) });
  }
});
