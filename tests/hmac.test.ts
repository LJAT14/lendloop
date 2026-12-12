import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MAX_SKEW_SECONDS, sign, verify } from "../convex/lib/hmac.ts";

const SECRET = "test-secret-not-real";
const BODY = JSON.stringify({ eventId: "abc", type: "request.created" });
const NOW = 1_800_000_000;

test("sign produces sha256=<64 hex chars>", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
});

test("signature matches Node's crypto (what the n8n Code nodes use)", async () => {
  const expected = "sha256=" + createHmac("sha256", SECRET).update(`${NOW}.${BODY}`).digest("hex");
  assert.equal(await sign(SECRET, NOW, BODY), expected);
});

test("verify accepts a fresh, correct signature", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  assert.deepEqual(await verify(SECRET, String(NOW), sig, BODY, NOW), { ok: true });
});

test("verify accepts a timestamp exactly at the tolerance edge", async () => {
  const ts = NOW - MAX_SKEW_SECONDS;
  const sig = await sign(SECRET, ts, BODY);
  assert.equal((await verify(SECRET, String(ts), sig, BODY, NOW)).ok, true);
});

test("verify rejects a tampered body", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  const result = await verify(SECRET, String(NOW), sig, BODY.replace("abc", "abd"), NOW);
  assert.deepEqual(result, { ok: false, reason: "bad signature" });
});

test("verify rejects the wrong secret", async () => {
  const sig = await sign("another-secret", NOW, BODY);
  assert.equal((await verify(SECRET, String(NOW), sig, BODY, NOW)).ok, false);
});

test("verify rejects a changed timestamp (it is part of the signed message)", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  const result = await verify(SECRET, String(NOW + 1), sig, BODY, NOW);
  assert.deepEqual(result, { ok: false, reason: "bad signature" });
});

test("verify rejects old and future timestamps (replay window)", async () => {
  for (const ts of [NOW - MAX_SKEW_SECONDS - 1, NOW + MAX_SKEW_SECONDS + 1]) {
    const sig = await sign(SECRET, ts, BODY);
    const result = await verify(SECRET, String(ts), sig, BODY, NOW);
    assert.deepEqual(result, { ok: false, reason: "timestamp outside tolerance" });
  }
});

test("verify rejects missing headers, bad timestamps and a missing secret", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  assert.equal((await verify(SECRET, null, sig, BODY, NOW)).ok, false);
  assert.equal((await verify(SECRET, String(NOW), null, BODY, NOW)).ok, false);
  assert.deepEqual(await verify(SECRET, "12.5", sig, BODY, NOW), { ok: false, reason: "bad timestamp" });
  assert.deepEqual(await verify(SECRET, "abc", sig, BODY, NOW), { ok: false, reason: "bad timestamp" });
  assert.deepEqual(await verify(undefined, String(NOW), sig, BODY, NOW), {
    ok: false,
    reason: "server not configured",
  });
  assert.deepEqual(await verify("", String(NOW), sig, BODY, NOW), {
    ok: false,
    reason: "server not configured",
  });
});

test("verify rejects signatures of a different length or format", async () => {
  const sig = await sign(SECRET, NOW, BODY);
  assert.equal((await verify(SECRET, String(NOW), sig.slice(7), BODY, NOW)).ok, false);
  assert.equal((await verify(SECRET, String(NOW), sig + "0", BODY, NOW)).ok, false);
  assert.equal((await verify(SECRET, String(NOW), sig.toUpperCase(), BODY, NOW)).ok, false);
});

test("an empty body still signs and verifies", async () => {
  const sig = await sign(SECRET, NOW, "");
  assert.equal((await verify(SECRET, String(NOW), sig, "", NOW)).ok, true);
});
