import { Readable } from "node:stream";
/** Stub only HTTP/network boundaries; real backend seed/read/inventory/relay/lifecycle.
 * This is contract mechanics, not evidence of a hosted database or authoring success.
 */
export function syntheticHostedTransport() {
  let sequence = 0,
    handler,
    closed = 0;
  const next = () => `synthetic-${++sequence}`;
  const documents = new Map(),
    revisions = new Map(),
    threads = new Map(),
    folders = new Map(),
    proposals = new Map(),
    calls = [];
  const tools = [
    "diagram_read",
    "diagram_create",
    "diagram_write",
    "document_read",
    "document_create",
    "document_write",
    "comment_list",
    "comment_read",
    "comment_reply",
    "comment_resolve",
    "illustration_build",
  ].map((name) => ({
    name,
    annotations: { readOnlyHint: !/create|write|reply|resolve/.test(name) },
    inputSchema: {
      properties: {
        input: { properties: { toolkitVersion: { const: "1.0.0" } } },
      },
    },
  }));
  const transport = {
    secrets: () => ["synthetic-session-secret"],
    async request({
      actor = "author",
      method = "GET",
      path,
      body,
      headers = {},
    }) {
      calls.push({ actor, method, path, body, headers });
      const url = new URL(path, "http://127.0.0.1"),
        parts = url.pathname.split("/").filter(Boolean);
      const ok = (body, status = 200) => ({
        status,
        body: structuredClone(body),
        etag: '"synthetic-etag"',
      });
      if (path === "/api/v1/personal")
        return ok({ root: { id: `root-${actor}` } });
      if (url.pathname.endsWith("/principals"))
        return ok({
          items: [
            { objectId: "bea-id", tenantId: "tenant" },
            { objectId: "dana-id", tenantId: "tenant" },
          ],
        });
      if (path === "/api/v1/folders" && method === "POST") {
        const id = next();
        folders.set(id, { ...body, id, actor });
        return ok({ id }, 201);
      }
      if (path === "/api/v1/me/api-keys" && method === "POST")
        return ok(
          { key: { id: "key-id" }, secret: "synthetic-personal-api-secret" },
          201,
        );
      if (path === "/api/v1/me/api-keys/key-id" && method === "DELETE")
        return ok(null, 204);
      if (path === "/api/v1/documents" && method === "POST") {
        const id = next(),
          revisionId = next();
        documents.set(id, {
          id,
          headRevisionId: revisionId,
          publicationId: null,
          kind: body.kind,
          folderId: body.folderId,
          visibility: "shared",
          actor,
        });
        revisions.set(revisionId, {
          id: revisionId,
          documentId: id,
          yaml: body.yaml,
          valid: true,
        });
        return ok(documents.get(id), 201);
      }
      if (url.pathname === "/api/v1/documents" && method === "GET")
        return ok({
          items: [...documents.values()].filter(
            (d) =>
              d.folderId === url.searchParams.get("folderId") &&
              (url.searchParams.get("view") === "mine"
                ? d.visibility === "private"
                : d.visibility === "shared"),
          ),
          nextCursor: null,
        });
      if (parts[2] === "documents") {
        const id = parts[3],
          doc = documents.get(id);
        if (!doc) return ok({ code: "not-found" }, 404);
        if (
          actor === "author" &&
          doc.actor === "other" &&
          folders.get(doc.folderId).name === "Restricted evaluation"
        )
          return ok({ code: "not-found" }, 404);
        if (parts.length === 4) return ok(doc);
        if (parts[4] === "revisions") {
          if (method === "POST") {
            if (body.expectedRevisionId !== doc.headRevisionId)
              return ok({ code: "conflict" }, 409);
            const revisionId = next();
            revisions.set(revisionId, {
              id: revisionId,
              documentId: id,
              yaml: body.yaml,
              valid: true,
            });
            doc.headRevisionId = revisionId;
            return ok(revisions.get(revisionId), 201);
          }
          const revision = revisions.get(parts[5]);
          if (parts[6] === "snapshot")
            return ok({ root: { revisionId: revision.id }, components: [] });
          if (parts[6] === "references") {
            const refs = [...revision.yaml.matchAll(/ws\/([a-z0-9-]+)/g)].map(
              (m) => ({
                status: "draft",
                target: {
                  documentId: m[1],
                  revisionId: documents.get(m[1]).headRevisionId,
                  publicationId: null,
                },
              }),
            );
            return ok({ embeds: refs });
          }
          return ok(revision);
        }
        if (parts[4] === "comments" && method === "POST") {
          const threadId = next(),
            entryId = next(),
            view = {
              thread: {
                id: threadId,
                documentId: id,
                status: "open",
                createdBy: actor,
              },
              entries: [{ id: entryId, authorId: actor, body: body.body }],
              truncated: false,
            };
          threads.set(threadId, view);
          return ok(view, 201);
        }
      }
      if (parts[2] === "comments") {
        const view = threads.get(parts[3]);
        if (method === "PATCH") view.thread.status = body.status;
        return ok(view);
      }
      if (path === "/api/v1/proposals" && method === "POST") {
        const id = next();
        proposals.set(id, { id, ...body });
        return ok({ id }, 201);
      }
      if (parts[2] === "proposals") {
        const proposal = proposals.get(parts[3]);
        if (parts[4] === "approve") {
          const doc = documents.get(proposal.targetDocumentId);
          doc.publicationId = next();
          return ok({ publicationId: doc.publicationId }, 201);
        }
        return ok(proposal);
      }
      throw new Error(`Unstubbed ${method} ${path}`);
    },
    async mcp({ body }) {
      if (body.method === "tools/list")
        return {
          status: 200,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools },
          }),
          contentType: "application/json",
        };
      const name = body.params.name,
        args = body.params.arguments;
      let value = {},
        isError = false;
      if (name === "diagram_write") {
        const answer = await transport.request({
          method: "POST",
          path: `/api/v1/documents/${args.documentId}/revisions`,
          body: args,
        });
        value = answer.body;
        isError = answer.status === 409;
      } else if (name === "comment_reply") {
        const view = threads.get(args.threadId),
          entry = { id: next(), authorId: "author", body: args.body };
        if (args.resolve === true) view.thread.status = "resolved";
        view.entries.push(entry);
        value = entry;
      } else if (name === "comment_resolve") {
        threads.get(args.threadId).thread.status = "resolved";
      } else if (name === "diagram_create" || name === "document_create") {
        const answer = await transport.request({
          method: "POST",
          path: "/api/v1/documents",
          body: {
            ...args,
            kind: name === "document_create" ? "doc" : (args.kind ?? "diagram"),
          },
        });
        value = { document: answer.body };
      }
      return {
        status: 200,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            ...(isError ? { isError: true } : {}),
            content: [{ type: "text", text: JSON.stringify(value) }],
          },
        }),
        contentType: "application/json",
      };
    },
  };
  const serverFactory = (callback) => {
    handler = callback;
    return {
      once() {},
      listen(_port, _host, ready) {
        ready();
      },
      address() {
        return { port: 51999 };
      },
      closeAllConnections() {},
      close(done) {
        closed++;
        done();
      },
    };
  };
  async function invoke(mcp, name, args) {
    const body = {
        jsonrpc: "2.0",
        id: next(),
        method: "tools/call",
        params: { name, arguments: args },
      },
      req = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req, {
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcp.token}` },
    });
    return new Promise((resolve, reject) => {
      const res = {
        writeHead(status) {
          this.status = status;
        },
        end(text) {
          resolve({ status: this.status, body: JSON.parse(text) });
        },
      };
      handler(req, res).catch(reject);
    });
  }
  return {
    transport,
    serverFactory,
    invoke,
    documents,
    revisions,
    threads,
    calls,
    get closed() {
      return closed;
    },
  };
}
