// DG-399 B1: an RSA key and a minimal self-signed X.509 v1 certificate for
// it (DER written by hand, RSA-SHA256, valid from yesterday for 30 days),
// for the SAML tests' identity provider. node:crypto only.
import { X509Certificate, generateKeyPairSync, sign } from "node:crypto";

function derLength(length) {
  if (length < 128) return Buffer.from([length]);
  const bytes = [];
  for (let n = length; n; n >>= 8) bytes.unshift(n & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
};
/** `{privateKey, pem}`: PKCS#8 PEM key and its certificate as PEM. */
export function keyWithCertificate(commonName) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const algorithm = der(0x30, Buffer.from("06092a864886f70d01010b0500", "hex"));
  const name = der(
    0x30,
    der(
      0x31,
      der(
        0x30,
        Buffer.from("0603550403", "hex"),
        der(0x0c, Buffer.from(commonName)),
      ),
    ),
  );
  const time = (date) =>
    der(
      0x17,
      Buffer.from(`${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`),
    );
  const now = Date.now();
  const tbs = der(
    0x30,
    der(0x02, Buffer.from([1])),
    algorithm,
    name,
    der(0x30, time(new Date(now - 86400000)), time(new Date(now + 2592000000))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
  );
  const certificate = der(
    0x30,
    tbs,
    algorithm,
    der(0x03, Buffer.from([0]), sign("sha256", tbs, privateKey)),
  );
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate
    .toString("base64")
    .match(/.{1,64}/g)
    .join("\n")}\n-----END CERTIFICATE-----\n`;
  new X509Certificate(pem);
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
    pem,
  };
}
