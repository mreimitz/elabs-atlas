import { createServer } from "node:net";

/**
 * DG-403: a small SMTP receiver for the mail port's tests, on 127.0.0.1 and
 * an ephemeral port, no TLS. It speaks just enough of RFC 5321 (EHLO/HELO,
 * AUTH PLAIN and LOGIN, MAIL, RCPT, DATA, RSET, NOOP, QUIT) for nodemailer
 * and records each accepted message as `{ from, to, data, auth }`.
 *
 * `behaviour` (changeable between sends): `rejectRecipient` (550 to RCPT),
 * `rejectData` (554 after the message), `busy` (421 at the greeting),
 * `dropAfterData` (closes the connection once the message arrived, before
 * any reply). `sessions` counts connections, so a test can tell that the
 * adapter never retried.
 */
export async function startSmtpReceiver() {
  const messages = [];
  const behaviour = {};
  let sessions = 0;
  const sockets = new Set();
  const server = createServer((socket) => {
    sessions += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.setEncoding("latin1");
    const reply = (line) => socket.write(`${line}\r\n`);
    if (behaviour.busy) {
      reply("421 busy");
      socket.end();
      return;
    }
    let buffer = "";
    let mode = "command";
    let current = { from: null, to: [], auth: null };
    let data = "";
    let login = null;
    reply("220 receiver.test ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (;;) {
        if (mode === "data") {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          mode = "command";
          if (behaviour.dropAfterData) {
            socket.destroy();
            return;
          }
          if (behaviour.rejectData) reply("554 message refused");
          else {
            messages.push({
              ...current,
              data: data.replace(/\r\n\.\./g, "\r\n."),
            });
            reply("250 queued");
          }
          current = { from: null, to: [], auth: current.auth };
          data = "";
          continue;
        }
        const newline = buffer.indexOf("\r\n");
        if (newline === -1) return;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        if (login !== null) {
          login.push(Buffer.from(line, "base64").toString("utf8"));
          if (login.length === 1) reply("334 UGFzc3dvcmQ6");
          else {
            current.auth = { user: login[0], password: login[1] };
            login = null;
            reply("235 accepted");
          }
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO")
          socket.write(
            "250-receiver.test\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n",
          );
        else if (verb === "HELO") reply("250 receiver.test");
        else if (verb === "AUTH") {
          const [, kind, initial] = line.split(" ");
          if (kind?.toUpperCase() === "PLAIN" && initial) {
            const [, user, password] = Buffer.from(initial, "base64")
              .toString("utf8")
              .split("\0");
            current.auth = { user, password };
            reply("235 accepted");
          } else if (kind?.toUpperCase() === "LOGIN") {
            login = [];
            reply("334 VXNlcm5hbWU6");
          } else reply("504 unsupported");
        } else if (verb === "MAIL") {
          current.from = /<([^>]*)>/.exec(line)?.[1] ?? null;
          reply("250 ok");
        } else if (verb === "RCPT") {
          if (behaviour.rejectRecipient) reply("550 no such user");
          else {
            current.to.push(/<([^>]*)>/.exec(line)?.[1] ?? null);
            reply("250 ok");
          }
        } else if (verb === "DATA") {
          mode = "data";
          reply("354 go ahead");
        } else if (verb === "RSET") {
          current = { from: null, to: [], auth: current.auth };
          reply("250 ok");
        } else if (verb === "NOOP") reply("250 ok");
        else if (verb === "QUIT") {
          reply("221 bye");
          socket.end();
          return;
        } else reply("502 unknown");
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    messages,
    behaviour,
    get sessions() {
      return sessions;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * The MIME parts of one received message (no decoder needed: nodemailer
 * writes simple multipart bodies): each `{ headers, body }`, with header
 * names lower-cased, unfolded.
 */
export function mimeParts(data) {
  const parts = [];
  const walk = (text) => {
    const split = text.indexOf("\r\n\r\n");
    const head = split === -1 ? text : text.slice(0, split);
    const body = split === -1 ? "" : text.slice(split + 4);
    const headers = {};
    for (const line of head.replace(/\r\n[ \t]+/g, " ").split("\r\n")) {
      const colon = line.indexOf(":");
      if (colon > 0)
        headers[line.slice(0, colon).trim().toLowerCase()] = line
          .slice(colon + 1)
          .trim();
    }
    const boundary = /boundary="?([^";]+)"?/i.exec(
      headers["content-type"] ?? "",
    )?.[1];
    if (!boundary) {
      parts.push({ headers, body });
      return headers;
    }
    for (const section of body.split(`--${boundary}`).slice(1)) {
      if (section.startsWith("--")) break;
      walk(section.replace(/^\r\n/, ""));
    }
    return headers;
  };
  const headers = walk(data);
  return { headers, parts };
}
