// Agent 2, part 3: what one change costs to deliver.
// A: Atlas's real per-reader event filter (event-services.mjs listVisible) at commit c82d733f84, N open pages, one event.
// B: a per-table channel: one read of the log for the process, one text per table, written to N real HTTP streams.
import { createServer, get, Agent } from "node:http"; import { fork } from "node:child_process"; import { performance } from "node:perf_hooks";
const nap = (ms) => new Promise((r) => setTimeout(r, ms)), r1 = (x) => Math.round(x * 10) / 10;
if (process.argv[2] === "clients") { // the readers live in another process, so server CPU is measured alone
  const [port, n, tables] = process.argv.slice(3).map(Number); let got = 0; const lat = []; const agent = new Agent({ maxSockets: Infinity });
  for (let i = 0; i < n; i++) get({ port, agent, path: `/?t=${i % tables}` }, (res) => res.on("data", (d) => { const now = Date.now(); for (const m of d.toString().matchAll(/"s":(\d+)/g)) { got++; if (got % 7 === 0) lat.push(now - Number(m[1])); } }));
  process.on("message", (m) => { if (m === "start") { got = 0; lat.length = 0; } else { lat.sort((a, b) => a - b); process.send({ got, p50: lat[lat.length >> 1], p95: lat[Math.floor(lat.length * 0.95)] }); } });
} else {
  const out = {};
  for (const [n, tables, perSec] of [[500, 50, 2], [500, 1, 10], [2000, 100, 2], [2000, 1, 10]]) {
    const subs = new Map(); const srv = createServer((req, res) => { const t = Number(new URL(req.url, "http://x").searchParams.get("t")); res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(": open\n\n"); (subs.get(t) ?? subs.set(t, new Set()).get(t)).add(res); }); srv.listen(0); await new Promise((r) => srv.once("listening", r));
    const c = fork(process.argv[1], ["clients", srv.address().port, n, tables]); let open = 0; while ((open = [...subs.values()].reduce((a, s) => a + s.size, 0)) < n) await nap(50); await nap(300); c.send("start");
    const cpu = process.cpuUsage(), s = performance.now(); let sent = 0; const row = { id: "0f8f8f8f-0000-4000-8000-000000000000", c: { c1: "some changed text", c3: 12345 }, by: "Bea" };
    for (let i = 0; i < 5 * perSec; i++) { for (const [t, set] of subs) { const text = `id: ${i}\nevent: rows\ndata: ${JSON.stringify({ t, n: i, s: Date.now(), rows: [row] })}\n\n`; for (const res of set) { res.write(text); sent++; } } await nap(1000 / perSec); }
    const used = process.cpuUsage(cpu), wall = (performance.now() - s) * 1000; await nap(500); c.send("stop"); const got = await new Promise((r) => c.once("message", r)); c.kill(); srv.closeAllConnections(); srv.close();
    out[`${n} open grids on ${tables} table(s), ${perSec} batches/s each`] = { messagesPerSecond: Math.round(sent / (wall / 1e6)), delivered: got.got === sent, cpuShareOfOneCore: r1((100 * (used.user + used.system)) / wall) + " %", p50ms: got.p50, p95ms: got.p95 }; }
  console.log(JSON.stringify(out, null, 1)); process.exit(0); }
