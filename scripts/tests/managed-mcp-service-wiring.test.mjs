/**
 * DG-591: no service is lost on its way to the hosted MCP tools.
 *
 * A service goes through three lists of names: composition.mjs passes it to
 * `mcpAdapter`, routes/mcp.mjs takes it and hands it to `createManagedTools`,
 * and mcp/tools.mjs takes it there. JavaScript drops a name the next list does
 * not take without a word, and the tool then answers as if the service were
 * switched off. That happened to `whiteboardExports` (DG-542) and `tableLive`
 * (DG-589): their own tests build the tools directly and stayed green.
 *
 * The lists are read from the source, so that a service composition passes
 * only under a condition counts too. That a service also works through the
 * endpoint is proven in managed-mcp.test.mjs.
 *
 * What this cannot see: the last link, from `createManagedTools` to each tool
 * file, and an argument a tool leaves out when it calls its service (the
 * whiteboard's `render` and `export` sent no request ID, so their export record
 * was refused). Only a call through the endpoint over the real service finds those.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/** What the adapter takes for itself: nothing of it belongs in a tool. */
const ADAPTER_OWN = [
  "allowedOrigins",
  "authenticateBearer",
  "callBudgetMs",
  "longCallBudgetMs",
  "rateLimit",
  "retries",
];

const parse = async (path) =>
  ts.createSourceFile(
    path,
    await readFile(new URL(`../../${path}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
const composition = await parse("server/managed/composition.mjs");
const route = await parse("server/managed/routes/mcp.mjs");
const tools = await parse("server/managed/mcp/tools.mjs");

/** Every node below `root` that `wanted` accepts. */
function all(root, wanted) {
  const found = [];
  const visit = (node) => {
    if (wanted(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}
function only(nodes, what) {
  assert.equal(nodes.length, 1, `exactly one ${what}`);
  return nodes[0];
}
const functionNamed = (root, name) =>
  only(
    all(root, (n) => ts.isFunctionDeclaration(n) && n.name?.text === name),
    `function ${name}`,
  );
/** The names a function takes from its one argument object. */
function taken(fn) {
  const { name } = only([...fn.parameters], "parameter");
  assert.ok(ts.isObjectBindingPattern(name));
  return name.elements.map((element) => {
    assert.equal(element.dotDotDotToken, undefined, "no rest of the names");
    return (element.propertyName ?? element.name).text;
  });
}
/** The argument object of the one call of `name` below `root`. */
function passed(root, name) {
  const call = only(
    all(
      root,
      (n) =>
        ts.isCallExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === name,
    ),
    `call of ${name}`,
  );
  const argument = only([...call.arguments], "argument");
  assert.ok(ts.isObjectLiteralExpression(argument));
  return argument;
}
/** The object a `const name = {…}` below `root` holds, or undefined. */
const constant = (root, name) =>
  all(
    root,
    (n) =>
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === name,
  )[0]?.initializer;
/** The keys of an object literal, those it spreads in under a condition too. */
function keys(node, root) {
  if (ts.isParenthesizedExpression(node)) return keys(node.expression, root);
  if (ts.isConditionalExpression(node))
    return [...keys(node.whenTrue, root), ...keys(node.whenFalse, root)];
  if (ts.isIdentifier(node)) {
    const value = constant(root, node.text);
    assert.ok(value, `cannot read what ...${node.text} spreads`);
    return keys(value, root);
  }
  assert.ok(
    ts.isObjectLiteralExpression(node),
    `cannot read the names in ${node.getText().slice(0, 80)}`,
  );
  return node.properties.flatMap((property) =>
    ts.isSpreadAssignment(property)
      ? keys(property.expression, root)
      : [property.name.text],
  );
}
/** The names a piece of code reads, through the constants of `root` too. */
function names(node, root, seen = new Set()) {
  for (const { text } of all(node, (n) => {
    if (!ts.isIdentifier(n)) return false;
    const { parent } = n;
    // `a.name` and `{ name: … }` name a part, not a value that is read.
    return !(
      (ts.isPropertyAccessExpression(parent) && parent.name === n) ||
      (ts.isPropertyAssignment(parent) && parent.name === n)
    );
  })) {
    if (seen.has(text)) continue;
    seen.add(text);
    const value = constant(root, text);
    if (value) names(value, root, seen);
  }
  return seen;
}
const missing = (from, to) => [...new Set(from)].filter((n) => !to.includes(n));

const adapter = functionNamed(route, "mcpAdapter");
const accepted = taken(adapter);
const handed = passed(adapter, "createManagedTools");
const handedKeys = keys(handed, adapter);

test("DG-591: the MCP adapter takes every service composition passes", () => {
  const given = keys(passed(composition, "mcpAdapter"), composition);
  // The reading sees plain names and those under a condition.
  for (const name of ["reads", "stories", "layout", "rateLimit"])
    assert.ok(given.includes(name), name);
  assert.deepEqual(
    missing(given, accepted),
    [],
    "composition.mjs passes what routes/mcp.mjs drops",
  );
});

test("DG-591: every service the MCP adapter takes reaches the tools", () => {
  const reached = [...names(handed, adapter)];
  assert.deepEqual(
    missing(accepted, [...reached, ...ADAPTER_OWN]),
    [],
    "routes/mcp.mjs takes what it does not hand to the tools",
  );
  // The short list stays true: each is taken, and none is handed on.
  assert.deepEqual(missing(ADAPTER_OWN, accepted), []);
  assert.deepEqual(
    ADAPTER_OWN.filter((name) => reached.includes(name)),
    [],
  );
});

test("DG-591: the adapter hands the tools what they take, and nothing else", () => {
  const wanted = taken(functionNamed(tools, "createManagedTools"));
  assert.deepEqual(
    missing(wanted, handedKeys),
    [],
    "mcp/tools.mjs takes what routes/mcp.mjs does not hand over",
  );
  assert.deepEqual(
    missing(handedKeys, wanted),
    [],
    "routes/mcp.mjs hands over what mcp/tools.mjs drops",
  );
});
