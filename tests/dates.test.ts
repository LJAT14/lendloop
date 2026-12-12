import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, daysBetween, isIsoDate, rangesOverlap, todayUtc } from "../convex/lib/dates.ts";

test("isIsoDate accepts real calendar dates", () => {
  for (const d of ["2026-01-01", "2026-12-31", "2028-02-29"]) assert.equal(isIsoDate(d), true, d);
});

test("isIsoDate rejects impossible dates and other formats", () => {
  for (const d of [
    "2026-02-29", // not a leap year
    "2026-13-01",
    "2026-04-31",
    "2026-00-10",
    "2026-1-01",
    "26-01-01",
    "2026/01/01",
    "2026-01-01T00:00:00Z",
    " 2026-01-01",
    "",
    "not a date",
  ]) {
    assert.equal(isIsoDate(d), false, JSON.stringify(d));
  }
});

test("todayUtc uses UTC, not local time", () => {
  assert.equal(todayUtc(Date.UTC(2026, 11, 11, 23, 59, 59)), "2026-12-11");
  assert.equal(todayUtc(Date.UTC(2026, 11, 12, 0, 0, 0)), "2026-12-12");
});

test("rangesOverlap treats both ranges as inclusive", () => {
  // Same day at the edges counts as overlap.
  assert.equal(rangesOverlap("2026-12-01", "2026-12-05", "2026-12-05", "2026-12-08"), true);
  assert.equal(rangesOverlap("2026-12-05", "2026-12-08", "2026-12-01", "2026-12-05"), true);
  // One inside the other.
  assert.equal(rangesOverlap("2026-12-01", "2026-12-31", "2026-12-10", "2026-12-12"), true);
  assert.equal(rangesOverlap("2026-12-10", "2026-12-12", "2026-12-01", "2026-12-31"), true);
  // Single-day ranges.
  assert.equal(rangesOverlap("2026-12-03", "2026-12-03", "2026-12-03", "2026-12-03"), true);
});

test("rangesOverlap is false for ranges that only touch on adjacent days", () => {
  assert.equal(rangesOverlap("2026-12-01", "2026-12-04", "2026-12-05", "2026-12-08"), false);
  assert.equal(rangesOverlap("2026-12-05", "2026-12-08", "2026-12-01", "2026-12-04"), false);
});

test("rangesOverlap compares across month and year boundaries", () => {
  assert.equal(rangesOverlap("2026-12-30", "2027-01-02", "2027-01-01", "2027-01-05"), true);
  assert.equal(rangesOverlap("2026-12-30", "2026-12-31", "2027-01-01", "2027-01-05"), false);
});

test("daysBetween and addDays", () => {
  assert.equal(daysBetween("2026-12-11", "2026-12-11"), 0);
  assert.equal(daysBetween("2026-12-11", "2026-12-14"), 3);
  assert.equal(daysBetween("2026-12-14", "2026-12-11"), -3);
  assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2); // leap year
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2026-12-11", 0), "2026-12-11");
});
