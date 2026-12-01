import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * The address policy of every server-side connection to an address a person
 * typed: the DG-283 link details and DG-313 picture fetch (link-info.mjs,
 * image-fetch.mjs, `isBlockedAddress`) and, since DG-64 S3a, the setup and
 * sign-in-settings connection tests (setup-probes.mjs, `addressClass` and
 * `probeAddressPolicy`). One list of ranges serves both.
 *
 * The caller resolves the host itself, checks every resolved address and
 * connects to the checked one (`pinnedLookup`), so a second DNS answer
 * cannot swap it (DNS rebinding). Nothing here opens a connection.
 */

const v4 = (list) => {
  const block = new BlockList();
  for (const [network, prefix] of list)
    block.addSubnet(network, prefix, "ipv4");
  return block;
};

const blockedV4 = v4([
  ["0.0.0.0", 8], // "this network", including 0.0.0.0
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // shared address space (carrier NAT, some metadata)
  ["127.0.0.0", 8], // loopback
  ["168.63.129.16", 32], // Azure platform (WireServer, platform DNS, probes)
  ["169.254.0.0", 16], // link-local, including 169.254.169.254 metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["192.175.48.0", 24], // AS112 reverse-DNS sink
  ["192.31.196.0", 24], // AS112 (DNAME redirection)
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, including 255.255.255.255
]);

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedGlobalV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 32], // Teredo (embeds an IPv4 address)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (embeds an IPv4 address)
  ["3fff::", 20], // documentation
])
  blockedGlobalV6.addSubnet(network, prefix, "ipv6");

/**
 * Whether an IP address must never be fetched by the link details or the
 * picture fetch. Anything that is not a valid IPv4 or IPv6 literal is
 * blocked too.
 */
export function isBlockedAddress(address) {
  if (typeof address !== "string") return true;
  const bare = address.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  if (family === 4) return blockedV4.check(bare, "ipv4");
  if (family === 6) {
    // Zone identifiers (fe80::1%eth0) only ever name local links.
    if (bare.includes("%")) return true;
    return !globalV6.check(bare, "ipv6") || blockedGlobalV6.check(bare, "ipv6");
  }
  return true;
}

// --- Address classes (the connection tests) ------------------------------

const loopbackV4 = v4([["127.0.0.0", 8]]);
// Private networks a self-hosted edition's identity provider or SMTP relay
// may sit on: RFC 1918 and the shared (carrier NAT) space.
const privateV4 = v4([
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
]);
const privateV6 = new BlockList();
privateV6.addSubnet("fc00::", 7, "ipv6"); // unique local addresses
// Cloud metadata services inside the private ranges above: never a
// provider, always refused.
const metadataV4 = v4([["100.100.100.200", 32]]); // Alibaba Cloud
const metadataV6 = new BlockList();
metadataV6.addAddress("fd00:ec2::254", "ipv6"); // Amazon EC2
metadataV6.addAddress("fd20:ce::254", "ipv6"); // Google Cloud

/** The eight 16-bit groups of an IPv6 literal (valid per `isIP`), or null. */
function groupsOf(text) {
  let body = text.toLowerCase();
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(body);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    body = `${body.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = body.includes("::") ? body.split("::") : [body, null];
  const part = (side) => (side ? side.split(":") : []);
  const left = part(head);
  const right = tail === null ? [] : part(tail);
  const fill = tail === null ? 0 : 8 - left.length - right.length;
  if (fill < 0) return null;
  const groups = [...left, ...Array(fill).fill("0"), ...right].map((g) =>
    parseInt(g, 16),
  );
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

const ipv4Of = (high, low) =>
  `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;

/**
 * The IPv4 address an IPv6 address carries in its last 32 bits as an
 * IPv4-mapped (`::ffff:0:0/96`), IPv4-compatible (`::/96`, except `::` and
 * `::1`), IPv4-translated (`::ffff:0:0:0/96`) or well-known NAT64
 * (`64:ff9b::/96`) form; otherwise null. The local-use NAT64 prefix
 * (`64:ff9b:1::/48`) places the IPv4 address by the operator's prefix
 * length, so it is not read here and stays blocked.
 */
function embeddedIPv4(groups) {
  const zero = (from, to) => groups.slice(from, to).every((g) => g === 0);
  const tail = ipv4Of(groups[6], groups[7]);
  if (zero(0, 5) && groups[5] === 0xffff) return tail; // mapped
  if (zero(0, 4) && groups[4] === 0xffff && groups[5] === 0) return tail; // translated
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return tail; // NAT64
  if (zero(0, 6) && (groups[6] !== 0 || groups[7] > 1)) return tail; // compatible
  return null;
}

/**
 * The class of `address` for a connection test: `public`, `private`
 * (RFC 1918, 100.64.0.0/10, IPv6 unique local fc00::/7), `loopback`
 * (127.0.0.0/8, ::1) or `blocked` (everything `isBlockedAddress` refuses
 * otherwise: link-local and cloud metadata, including the metadata
 * addresses inside the private ranges (100.100.100.200, fd00:ec2::254,
 * fd20:ce::254), unspecified, multicast,
 * reserved and broadcast, documentation, the Azure platform address, IPv6
 * zone identifiers, and anything that is not an IP literal). An IPv6 form
 * that carries an IPv4 address (mapped, compatible, translated, NAT64) has
 * the class of that IPv4 address.
 */
export function addressClass(address) {
  if (typeof address !== "string") return "blocked";
  const bare = address.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  if (family === 4) {
    if (loopbackV4.check(bare, "ipv4")) return "loopback";
    if (metadataV4.check(bare, "ipv4")) return "blocked";
    if (privateV4.check(bare, "ipv4")) return "private";
    return blockedV4.check(bare, "ipv4") ? "blocked" : "public";
  }
  if (family !== 6 || bare.includes("%")) return "blocked";
  const groups = groupsOf(bare);
  if (!groups) return "blocked";
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] <= 1)
    return groups[7] === 1 ? "loopback" : "blocked"; // ::1 and ::
  const carried = embeddedIPv4(groups);
  if (carried) return addressClass(carried);
  if (metadataV6.check(bare, "ipv6")) return "blocked";
  if (privateV6.check(bare, "ipv6")) return "private";
  return isBlockedAddress(bare) ? "blocked" : "public";
}

/**
 * The connection tests' address policy: `(address) => boolean`. A public
 * address always passes and a blocked one never does; a private one passes
 * unless `privateNetworks` is `deny` (ATLAS_PROBE_PRIVATE_NETWORKS,
 * config.mjs); a loopback one only with `loopback`
 * (the development server's issuer, or the SMTP test when private networks
 * are allowed).
 */
export function probeAddressPolicy({
  privateNetworks = "allow",
  loopback = false,
} = {}) {
  const denyPrivate = privateNetworks === "deny";
  return (address) => {
    const kind = addressClass(address);
    if (kind === "public") return true;
    if (kind === "private") return !denyPrivate;
    if (kind === "loopback") return loopback === true;
    return false;
  };
}

// --- Resolution -----------------------------------------------------------

/** The system resolver: every address of a host name. */
export async function systemResolve(hostname) {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

/** A `lookup` for node's sockets that answers only the checked address. */
export const pinnedLookup =
  (address, family) => (hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    if (typeof options === "object" && options?.all)
      done(null, [{ address, family }]);
    else done(null, address, family);
  };

/** A host whose address the policy refuses; it never names the address. */
export class AddressRefusedError extends Error {
  constructor() {
    super("The address is not allowed.");
    this.name = "AddressRefusedError";
    this.code = "address-refused";
  }
}

/**
 * The one checked address to connect to for `host` (a name or an IP
 * literal, brackets allowed): `{ address, family }`. `resolve(host)` answers
 * `[{ address, family }]`; when any answer is refused by `allowed`, or the
 * literal is, the host is refused as a whole (`AddressRefusedError`). A
 * name without answers is an `ENOTFOUND` error, as the system's.
 */
export async function checkedHostAddress(host, { resolve, allowed }) {
  const bare = String(host).replace(/^\[|\]$/g, "");
  const literal = isIP(bare);
  if (literal) {
    if (!allowed(bare)) throw new AddressRefusedError();
    return { address: bare, family: literal };
  }
  const answers = await resolve(bare);
  if (!Array.isArray(answers) || answers.length === 0)
    throw Object.assign(new Error("The name has no address."), {
      code: "ENOTFOUND",
    });
  for (const answer of answers)
    if (!answer || !allowed(answer.address)) throw new AddressRefusedError();
  const { address } = answers[0];
  return { address, family: isIP(address) };
}
