import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import {
  createDeploymentSettingSeal,
  createTokenSeal,
  DEPLOYMENT_SETTING_SEAL_INFO,
  MAX_SEALED_LENGTH,
  MAX_SEALED_TOKEN_BYTES,
  TOKEN_SEAL_INFO,
} from "../../server/managed/token-seal.mjs";

// Held directory tokens (owner decision 2026-10-21, "keep directory link"):
// each person's delegated refresh token is sealed with AES-256-GCM under a
// per-seal HKDF subkey of the ATLAS_CURSOR_KEYS keyring, bound to the person.
const tenantId = "11111111-1111-4111-8111-111111111111";
const objectId = "22222222-2222-4222-8222-222222222222";
const otherObject = "33333333-3333-4333-8333-333333333333";
const otherTenant = "44444444-4444-4444-8444-444444444444";
const token = "0.AAAA-refresh-token-text-for-the-seal-test";
const key = () => randomBytes(32).toString("base64url");
const ring = (...entries) =>
  parseCursorKeyring(entries.map(([id, k]) => `${id}:${k}`).join(","));

test("a sealed token opens for the same person and never shows the token", () => {
  const seal = createTokenSeal(ring(["k1", key()]));
  const sealed = seal.seal({ tenantId, objectId, token });
  assert.match(sealed, /^[A-Za-z0-9_-]+$/);
  assert.ok(sealed.length >= 64 && sealed.length <= MAX_SEALED_LENGTH);
  assert.ok(!sealed.includes(token));
  assert.ok(
    !Buffer.from(sealed, "base64url").toString("latin1").includes(token),
  );
  assert.equal(seal.open({ tenantId, objectId, sealed }), token);
  // Upper-case IDs are the same person.
  assert.equal(
    seal.open({
      tenantId: tenantId.toUpperCase(),
      objectId: objectId.toUpperCase(),
      sealed,
    }),
    token,
  );
  // A fresh salt and nonce every time.
  assert.notEqual(seal.seal({ tenantId, objectId, token }), sealed);
  // The longest token Atlas holds still fits the column.
  const longest = "x".repeat(MAX_SEALED_TOKEN_BYTES);
  const big = seal.seal({ tenantId, objectId, token: longest });
  assert.ok(big.length <= MAX_SEALED_LENGTH);
  assert.equal(seal.open({ tenantId, objectId, sealed: big }), longest);
});

test("another person, another tenant or another key never opens it", () => {
  const k1 = key();
  const seal = createTokenSeal(ring(["k1", k1]));
  const sealed = seal.seal({ tenantId, objectId, token });
  assert.equal(seal.open({ tenantId, objectId: otherObject, sealed }), null);
  assert.equal(seal.open({ tenantId: otherTenant, objectId, sealed }), null);
  // The same key ID with other key bytes.
  assert.equal(
    createTokenSeal(ring(["k1", key()])).open({ tenantId, objectId, sealed }),
    null,
  );
  // A keyring that does not list the key ID.
  assert.equal(
    createTokenSeal(ring(["k2", k1])).open({ tenantId, objectId, sealed }),
    null,
  );
});

test("the current key seals; a previous key still listed opens", () => {
  const old = key();
  const sealedBefore = createTokenSeal(ring(["old", old])).seal({
    tenantId,
    objectId,
    token,
  });
  const rotated = createTokenSeal(ring(["new", key()], ["old", old]));
  assert.equal(
    rotated.open({ tenantId, objectId, sealed: sealedBefore }),
    token,
  );
  const sealedAfter = rotated.seal({ tenantId, objectId, token });
  const bytes = Buffer.from(sealedAfter, "base64url");
  assert.equal(bytes.subarray(2, 2 + bytes[1]).toString("ascii"), "new");
  // Dropping the old key: its rows no longer open (that person signs in once more).
  assert.equal(
    createTokenSeal(ring(["new", key()])).open({
      tenantId,
      objectId,
      sealed: sealedBefore,
    }),
    null,
  );
});

test("any changed byte, truncation or malformed text opens to null without throwing", () => {
  const seal = createTokenSeal(ring(["k1", key()]));
  const sealed = seal.seal({ tenantId, objectId, token });
  const bytes = Buffer.from(sealed, "base64url");
  for (let i = 0; i < bytes.length; i++) {
    const changed = Buffer.from(bytes);
    changed[i] ^= 0x01;
    assert.equal(
      seal.open({ tenantId, objectId, sealed: changed.toString("base64url") }),
      null,
      `byte ${i}`,
    );
  }
  for (const bad of [
    sealed.slice(0, -1),
    sealed.slice(0, 20),
    `${sealed}A`,
    `${sealed}=`,
    "",
    "not base64url!",
    "A".repeat(MAX_SEALED_LENGTH + 1),
    null,
    42,
  ])
    assert.equal(seal.open({ tenantId, objectId, sealed: bad }), null);
  assert.equal(seal.open({ tenantId: "x", objectId, sealed }), null);
});

test("sealing refuses invalid people and tokens with a message that carries no token", () => {
  const seal = createTokenSeal(ring(["k1", key()]));
  for (const input of [
    { tenantId: "nope", objectId, token },
    { tenantId, objectId: "nope", token },
    { tenantId, objectId, token: "" },
    { tenantId, objectId, token: 42 },
    { tenantId, objectId, token: "x".repeat(MAX_SEALED_TOKEN_BYTES + 1) },
    { tenantId, objectId, token: "\ud800" },
  ])
    assert.throws(
      () => seal.seal(input),
      (error) =>
        error instanceof TypeError &&
        !error.message.includes(token) &&
        !error.message.includes("xxxxxxxx"),
    );
  assert.throws(() => createTokenSeal([]));
});

test("its HKDF info is its own, so no seal shares a subkey with a public cursor", async () => {
  const cursorSource = await readFile(
    new URL("../../server/managed/cursors.mjs", import.meta.url),
    "utf8",
  );
  const cursorInfo = cursorSource.match(
    /const HKDF_INFO = Buffer\.from\("([^"]+)"\)/,
  )[1];
  assert.equal(TOKEN_SEAL_INFO, "atlas-held-directory-token-v1");
  assert.notEqual(TOKEN_SEAL_INFO, cursorInfo);
  // Opening by hand: only the seal's own info derives the right subkey.
  const raw = randomBytes(32);
  const sealed = createTokenSeal(ring(["k1", raw.toString("base64url")])).seal({
    tenantId,
    objectId,
    token,
  });
  const bytes = Buffer.from(sealed, "base64url");
  const start = 2 + bytes[1];
  const salt = bytes.subarray(start, start + 16);
  const nonce = bytes.subarray(start + 16, start + 28);
  const body = bytes.subarray(start + 28, bytes.length - 16);
  const tag = bytes.subarray(bytes.length - 16);
  const open = (info) => {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(hkdfSync("sha256", raw, salt, Buffer.from(info), 32)),
      nonce,
      { authTagLength: 16 },
    );
    decipher.setAAD(
      Buffer.concat([
        bytes.subarray(0, start),
        Buffer.from(`${tenantId}/${objectId}`, "ascii"),
      ]),
    );
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString(
      "utf8",
    );
  };
  assert.equal(open(TOKEN_SEAL_INFO), token);
  assert.throws(() => open(cursorInfo));
});

test("the largest allowed setting value under a 16-character key ID seals within the column limit", () => {
  const keyId = "k".repeat(16);
  const settings = createDeploymentSettingSeal(ring([keyId, key()]));
  const value = "a".repeat(MAX_SEALED_TOKEN_BYTES);
  assert.equal(Buffer.byteLength(value), 16384);
  const sealed = settings.seal({ key: "sign-in.probe", value });
  assert.ok(sealed.length <= 22000, String(sealed.length));
  assert.equal(settings.open({ key: "sign-in.probe", sealed }), value);
});

// DG-401: a secret deployment setting is sealed under the same keyring with
// its own info string, bound to its setting key.
test("a sealed deployment setting opens only for its own key and its own seal", () => {
  const keys = ring(["k1", key()]);
  const settings = createDeploymentSettingSeal(keys);
  const value = "smtp-password-for-the-seal-test";
  const sealed = settings.seal({ key: "mail.smtp.password", value });
  assert.ok(!sealed.includes(value));
  assert.ok(
    !Buffer.from(sealed, "base64url").toString("latin1").includes(value),
  );
  assert.equal(settings.open({ key: "mail.smtp.password", sealed }), value);
  // Copied to another setting, opened by another key, or as another seal.
  assert.equal(settings.open({ key: "mail.smtp.username", sealed }), null);
  assert.equal(
    createDeploymentSettingSeal(ring(["k1", key()])).open({
      key: "mail.smtp.password",
      sealed,
    }),
    null,
  );
  assert.equal(
    createTokenSeal(keys).open({ tenantId, objectId, sealed }),
    null,
  );
  const held = createTokenSeal(keys).seal({ tenantId, objectId, token });
  assert.equal(
    settings.open({ key: "mail.smtp.password", sealed: held }),
    null,
  );
  assert.equal(settings.open({ key: "Not A Key", sealed }), null);
  assert.throws(() => settings.seal({ key: "Not A Key", value }), TypeError);
  assert.equal(DEPLOYMENT_SETTING_SEAL_INFO, "atlas-deployment-setting-v1");
  assert.notEqual(DEPLOYMENT_SETTING_SEAL_INFO, TOKEN_SEAL_INFO);
});
