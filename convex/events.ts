import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";
import { backoffMs, isRetryableStatus, MAX_ATTEMPTS } from "./lib/retry";

const REQUEST_TIMEOUT_MS = 10_000;

export const get = internalQuery({
  args: { outboundId: v.id("outboundEvents") },
  handler: async (ctx, { outboundId }) => await ctx.db.get(outboundId),
});

/**
 * Deliver one outbox event to the n8n webhook. Signs the stored payload with a
 * fresh timestamp on every attempt, so a retry hours later is still inside the
 * receiver's 5-minute window. Safe to run twice for the same event: it stops
 * if the event is no longer pending, and n8n drops duplicate eventIds.
 */
export const deliver = internalAction({
  args: { outboundId: v.id("outboundEvents") },
  handler: async (ctx, { outboundId }) => {
    const event = await ctx.runQuery(internal.events.get, { outboundId });
    if (!event || event.state !== "pending") return;

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_OUTBOUND_SECRET;
    if (!url || !secret) {
      // Retryable: the operator may set the variables before the next attempt.
      await ctx.runMutation(internal.events.recordFailure, {
        outboundId,
        error: "N8N_REQUEST_WEBHOOK_URL or LENDLOOP_OUTBOUND_SECRET is not set.",
        retryable: true,
      });
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = await sign(secret, timestamp, event.payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let error: string;
    let retryable = true;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: String(timestamp),
          [SIGNATURE_HEADER]: signature,
        },
        body: event.payload,
        signal: controller.signal,
      });
      if (res.ok) {
        await ctx.runMutation(internal.events.markDelivered, { outboundId });
        return;
      }
      error = `n8n responded with HTTP ${res.status}.`;
      retryable = isRetryableStatus(res.status);
    } catch (e) {
      error = controller.signal.aborted
        ? `No response from n8n within ${REQUEST_TIMEOUT_MS / 1000}s.`
        : `Network error: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      clearTimeout(timer);
    }
    await ctx.runMutation(internal.events.recordFailure, {
      outboundId,
      error: error.slice(0, 300),
      retryable,
    });
  },
});

export const markDelivered = internalMutation({
  args: { outboundId: v.id("outboundEvents") },
  handler: async (ctx, { outboundId }) => {
    const event = await ctx.db.get(outboundId);
    if (!event || event.state !== "pending") return;
    // Data minimisation: the payload holds the recipient's email and is not
    // needed once n8n has it. Failed events keep it so an admin can retry.
    await ctx.db.patch(outboundId, {
      state: "delivered",
      attempts: event.attempts + 1,
      lastError: undefined,
      payload: "",
    });
  },
});

/**
 * Count a failed attempt. Schedules the next try with exponential backoff, or
 * marks the event failed (visible to admins, who can retry it) once attempts
 * run out or the error is not worth retrying. Scheduling happens inside this
 * mutation, so the retry is committed together with the attempt count.
 */
export const recordFailure = internalMutation({
  args: { outboundId: v.id("outboundEvents"), error: v.string(), retryable: v.boolean() },
  handler: async (ctx, { outboundId, error, retryable }) => {
    const event = await ctx.db.get(outboundId);
    if (!event || event.state !== "pending") return;
    const attempts = event.attempts + 1;
    if (!retryable || attempts >= MAX_ATTEMPTS) {
      await ctx.db.patch(outboundId, { state: "failed", attempts, lastError: error });
      console.error(`Outbound event ${outboundId} failed after ${attempts} attempt(s): ${error}`);
      return;
    }
    await ctx.db.patch(outboundId, { attempts, lastError: error });
    await ctx.scheduler.runAfter(backoffMs(attempts), internal.events.deliver, { outboundId });
  },
});
