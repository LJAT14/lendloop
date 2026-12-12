import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_DELAY_MS, backoffMs, isRetryableStatus, MAX_ATTEMPTS } from "../convex/lib/retry.ts";

test("backoff doubles each attempt, without jitter", () => {
  const noJitter = () => 0;
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => backoffMs(n, noJitter)),
    [1, 2, 4, 8, 16].map((m) => m * BASE_DELAY_MS),
  );
});

test("jitter adds at most 20%", () => {
  const max = backoffMs(3, () => 0.9999);
  assert.ok(max >= 4 * BASE_DELAY_MS && max < 4 * BASE_DELAY_MS * 1.2);
});

test("all retries fit well inside an hour", () => {
  let total = 0;
  for (let n = 1; n < MAX_ATTEMPTS; n++) total += backoffMs(n, () => 0.9999);
  assert.ok(total < 60 * 60 * 1000, `total ${total}ms`);
});

test("only transient HTTP statuses are retried", () => {
  for (const s of [408, 429, 500, 502, 503, 504]) assert.equal(isRetryableStatus(s), true, String(s));
  for (const s of [400, 401, 403, 404, 413]) assert.equal(isRetryableStatus(s), false, String(s));
});
