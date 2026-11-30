/**
 * DG-226 F6 (owner decision 2026-11-24): the render service's address (web server side) and its
 * allowed job origins (render service side) are https, except a host private to the network,
 * so compose's `http://render:8090` keeps working. The two images share no module, so each
 * carries the rule; this file holds them equal. Pure: no browser, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseAllowedOrigins,
  privateNetworkHost as serviceRule,
} from "../../services/render/service.mjs";
import {
  privateNetworkHost as clientRule,
  renderServiceConfigFrom,
} from "../../server/managed/render-service-client.mjs";

const TOKEN = "t".repeat(40);

const PRIVATE = [
  "http://render:8090",
  "http://render-fixture:8099",
  "http://localhost:6181",
  "http://atlas.localhost",
  "http://render.internal:8080",
  "http://127.0.0.1:5342",
  "http://10.1.2.3",
  "http://172.16.0.1",
  "http://172.31.255.254:8090",
  "http://192.168.1.10",
  "http://[::1]:8090",
  "http://[fd12:3456::1]",
  "http://[fc00::1]",
];
const PUBLIC = [
  "http://atlas.example",
  "http://render.example.com:8090",
  "http://203.0.113.7",
  "http://8.8.8.8:8090",
  "http://172.32.0.1",
  "http://172.15.0.1",
  "http://192.169.0.1",
  "http://11.0.0.1",
  "http://0.0.0.0:8090",
  "http://[2001:db8::1]",
  "http://[fe80::1]",
  "http://[::ffff:a00:1]" /* ::ffff:10.0.0.1, refused: only plain loopback and unique-local IPv6 pass */,
  "http://localhost.example",
  "http://internal.example",
  "http://render.internal.example.com",
];

test("the service address: https anywhere, plain http only on a host private to the network", () => {
  for (const url of [
    ...PRIVATE,
    "https://atlas.example",
    "https://render.example.com:8443",
  ])
    assert.equal(
      renderServiceConfigFrom({ url, token: TOKEN }).status,
      "configured",
      url,
    );
  for (const url of PUBLIC)
    assert.equal(
      renderServiceConfigFrom({ url, token: TOKEN }).status,
      "invalid",
      url,
    );
  // https on the same public hosts is fine.
  for (const url of PUBLIC.map((u) => u.replace(/^http:/, "https:")))
    assert.equal(
      renderServiceConfigFrom({ url, token: TOKEN }).status,
      "configured",
      url,
    );
});

test("the allowed job origins: https anywhere, plain http only on a host private to the network", () => {
  assert.deepEqual([...parseAllowedOrigins(PRIVATE.join(","))], PRIVATE);
  assert.deepEqual(
    [...parseAllowedOrigins("https://atlas.example,https://203.0.113.7:8443")],
    ["https://atlas.example", "https://203.0.113.7:8443"],
  );
  for (const origin of PUBLIC) {
    assert.throws(() => parseAllowedOrigins(origin), /must be https/, origin);
    // One public http origin in a list refuses the whole list.
    assert.throws(
      () => parseAllowedOrigins(["https://atlas.example", origin]),
      /must be https/,
      origin,
    );
  }
});

test("the web server and the render service apply the same private-host rule", () => {
  const hosts = [...PRIVATE, ...PUBLIC].map((url) => new URL(url).hostname);
  for (const host of [...hosts, "", "RENDER", "render.", "[::1]", "::1"])
    assert.equal(clientRule(host), serviceRule(host), host);
  for (const url of PRIVATE)
    assert.equal(clientRule(new URL(url).hostname), true, url);
  for (const url of PUBLIC)
    assert.equal(clientRule(new URL(url).hostname), false, url);
  assert.equal(clientRule(undefined), false);
  assert.equal(serviceRule(undefined), false);
});
