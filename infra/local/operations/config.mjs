import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { defaultUpdatesRepository } from "./pack-default.mjs";

export const problem = (code, status = 400) =>
  Object.assign(new Error(code), { code, status });
export function repository(value, optional = false) {
  if (optional && value === "") return value;
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(
      value,
    ) ||
    value.endsWith(".git")
  )
    throw problem("invalid-repository");
  return value;
}
export function token(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_]{0,512}$/.test(value))
    throw problem("invalid-token");
  return value;
}
export function branch(value) {
  if (
    typeof value !== "string" ||
    value.length > 100 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(
      value,
    ) ||
    /\.\.|\/\/|\/\.|\.lock(?:\/|$)/.test(value) ||
    /[/.]$/.test(value)
  )
    throw problem("invalid-branch");
  return value;
}
export function fields(value, allowed, required = []) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k)) ||
    required.some((k) => !(k in value))
  )
    throw problem("invalid-request");
}
export async function openConfiguration({ directory, key }) {
  const bytes = Buffer.from(key ?? "", "base64url");
  if (bytes.length !== 32) throw problem("operations-key-invalid", 503);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "configuration.enc");
  let config = {
    updates: { repository: defaultUpdatesRepository(), token: "" },
    backup: { repository: "", branch: "main", token: "", enabled: false },
  };
  try {
    const encrypted = JSON.parse(await readFile(path, "utf8"));
    if (encrypted.version !== 1) throw problem("configuration-invalid", 503);
    const decipher = createDecipheriv(
      "aes-256-gcm",
      bytes,
      Buffer.from(encrypted.iv, "base64url"),
    );
    decipher.setAAD(Buffer.from("elabs-local-operations-v1"));
    decipher.setAuthTag(Buffer.from(encrypted.tag, "base64url"));
    config = JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(encrypted.data, "base64url")),
        decipher.final(),
      ]).toString("utf8"),
    );
  } catch (error) {
    if (error.code !== "ENOENT") throw problem("configuration-unreadable", 503);
  }
  let tail = Promise.resolve();
  return {
    get: () => structuredClone(config),
    update: (section, value) => {
      const operation = tail.then(async () => {
        const next = { ...config, [section]: { ...config[section], ...value } };
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", bytes, iv);
        cipher.setAAD(Buffer.from("elabs-local-operations-v1"));
        const data = Buffer.concat([
          cipher.update(JSON.stringify(next)),
          cipher.final(),
        ]);
        await writeFile(
          `${path}.tmp`,
          JSON.stringify({
            version: 1,
            iv: iv.toString("base64url"),
            tag: cipher.getAuthTag().toString("base64url"),
            data: data.toString("base64url"),
          }),
          { mode: 0o600 },
        );
        await rename(`${path}.tmp`, path);
        config = next;
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
}
