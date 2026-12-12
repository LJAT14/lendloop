"use client";

import { useCallback, useState } from "react";
import { ConvexError } from "convex/values";

/** A readable message for the user. Server rule violations arrive as ConvexError. */
export function errorMessage(e: unknown): string {
  if (e instanceof ConvexError) {
    return typeof e.data === "string" ? e.data : "That did not work. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

/** Run a mutation with a busy flag and a user-facing error message. */
export function useRunner() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clearError: () => setError(null) };
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function formatRange(start: string, end: string): string {
  if (start === end) return fullFmt.format(asDate(start));
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${(sameYear ? dayFmt : fullFmt).format(asDate(start))} – ${fullFmt.format(asDate(end))}`;
}

export function formatDateTime(ms: number): string {
  return timeFmt.format(new Date(ms));
}
