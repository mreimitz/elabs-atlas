// RS-45 probe: a sealed AI-made poll page saves answers into an Atlas table through the shell frame only.
// DATABASE_URL = an EMPTY throw-away database; PW_FROM = a package.json that can resolve `playwright`.
import http from "node:http"; import pg from "pg"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.PW_FROM ?? import.meta.url)("playwright");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query("CREATE TABLE user_rows(table_id text, id uuid DEFAULT gen_random_uuid() PRIMARY KEY, actor text, cells jsonb); CREATE UNIQUE INDEX one_each ON user_rows(table_id,actor) WHERE table_id='poll'");
const TABLES = { poll: { respond: true, columns: { choice: ["Red", "Green", "Blue"] } }, salaries: { respond: false, columns: {} } }; // what the server knows
const PAGE_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'";
const SHELL_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'";
const page = `<!doctype html><button id=g>Green</button><button id=s>try salaries</button><button id=x>bad value</button><button id=d>direct</button><p id=o></p><script>
let n=0;const wait={};addEventListener("message",e=>{wait[e.data.n]?.(e.data)});const ask=m=>new Promise(r=>{wait[++n]=r;parent.postMessage({...m,n},"*")});
const show=x=>o.textContent=JSON.stringify(x);
g.onclick=async()=>show(await ask({op:"add",table:"poll",cells:{choice:"Green"}}));
s.onclick=async()=>show(await ask({op:"add",table:"salaries",cells:{}}));
x.onclick=async()=>show(await ask({op:"add",table:"poll",cells:{choice:"<b>"}}));
d.onclick=()=>fetch("/api/rows/poll",{method:"POST"}).then(r=>show(r.status),e=>show("blocked"));
setInterval(async()=>{document.title=JSON.stringify(await ask({op:"count",table:"poll",by:"choice"}))},300)</script>`;
// The shell is Atlas code: it listens to its own child only and to the tables this page declared, never to a path the page names.
const shell = `const f=document.querySelector("iframe"),allowed=["poll"];addEventListener("message",async e=>{if(e.source!==f.contentWindow)return;const{n,op,table,cells,by}=e.data;
let a;if(!allowed.includes(table))a={error:"table-not-declared"};else{const r=await fetch("/api/rows/"+table+(op==="count"?"?by="+encodeURIComponent(by):""),op==="add"?{method:"POST",headers:{"Content-Type":"application/json","X-Atlas":"1"},body:JSON.stringify(cells)}:{});a=await r.json()}f.contentWindow.postMessage({n,...a},"*")})`;
const srv = http.createServer(async (q, s) => { const u = new URL(q.url, "http://x"), me = /who=(\w+)/.exec(q.headers.cookie ?? "")?.[1];
  const html = (b, csp) => { s.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": csp }); s.end(b); }, json = (c, b) => { s.writeHead(c, { "Content-Type": "application/json" }); s.end(JSON.stringify(b)); };
  if (u.pathname === "/shell") return html(`<!doctype html><iframe sandbox="allow-scripts" src="/page"></iframe><script src="/shell.js"></script>`, SHELL_CSP);
  if (u.pathname === "/shell.js") { s.writeHead(200, { "Content-Type": "text/javascript" }); return s.end(shell); }
  if (u.pathname === "/page") return html(page, PAGE_CSP);
  const t = TABLES[u.pathname.split("/")[3]]; if (!me) return json(401, { error: "signed-out" }); if (!t) return json(404, { error: "not-found" });
  if (q.method === "GET") return json(200, Object.fromEntries((await pool.query("SELECT cells->>$2 k,count(*)::int c FROM user_rows WHERE table_id=$1 GROUP BY 1", ["poll", u.searchParams.get("by")])).rows.map((r) => [r.k, r.c])));
  if (!t.respond || !q.headers["x-atlas"]) return json(403, { error: "forbidden" }); let b = ""; for await (const c of q) b += c; const cells = JSON.parse(b);
  for (const [k, v] of Object.entries(cells)) if (!t.columns[k]?.includes(v)) return json(422, { error: "bad-value", column: k });
  const r = await pool.query("INSERT INTO user_rows(table_id,actor,cells) VALUES('poll',$1,$2) ON CONFLICT DO NOTHING RETURNING id", [me, cells]); return json(r.rowCount ? 201 : 409, r.rowCount ? { saved: true } : { error: "already-answered" }); });
await new Promise((r) => srv.listen(0, r)); const base = "http://localhost:" + srv.address().port;
const b = await chromium.launch({ args: ["--no-sandbox"] }), out = {};
const person = async (who) => { const c = await b.newContext(); await c.addCookies([{ name: "who", value: who, url: base, httpOnly: true, sameSite: "Lax" }]); const p = await c.newPage(); await p.goto(base + "/shell"); const f = p.frames()[1]; await f.waitForSelector("#g");
  return { click: async (i) => { await f.evaluate(() => { o.textContent = ""; }); await f.click(i); await f.waitForFunction(() => o.textContent); return f.textContent("#o"); }, title: () => f.evaluate(() => document.title) }; };
const anna = await person("anna"), ben = await person("ben");
out["Anna answers"] = await anna.click("#g"); out["Anna answers again"] = await anna.click("#g"); out["Ben answers"] = await ben.click("#g");
await new Promise((r) => setTimeout(r, 800)); out["Anna's page shows without reload"] = await anna.title();
out["page asks for a table it did not declare"] = await anna.click("#s"); out["page sends a value that is no choice"] = await ben.click("#x"); out["page calls Atlas directly"] = await anna.click("#d");
out["rows in PostgreSQL"] = (await pool.query("SELECT actor,cells FROM user_rows ORDER BY actor")).rows; assert.equal(out["rows in PostgreSQL"].length, 2);
console.log(JSON.stringify(out, null, 1)); await b.close(); srv.close(); await pool.end();
