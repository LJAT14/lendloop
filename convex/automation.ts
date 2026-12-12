import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { daysBetween } from "./lib/dates";
import { firstName } from "./lib/outbox";

/** Kinds n8n may write back. Anything else is rejected at the HTTP layer and here. */
export const ACTIVITY_KINDS = [
  "notification_sent",
  "notification_failed",
  "overdue_reminder_sent",
  "overdue_reminder_failed",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_STATUSES = ["ok", "error", "info"] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export function reminderKey(requestId: string, today: string) {
  return `overdue:${requestId}:${today}`;
}

/**
 * Approved loans past their due date that have not had a reminder today.
 * A reminder counts once n8n has written back `overdue:<id>:<today>`, so a
 * second run on the same day (a retry, or a manual run) sends nothing twice.
 *
 * Data minimisation: only the borrower's first name and email, the tool name,
 * the due date and the lender's first name. Nothing else about either person.
 */
export const overdueForReminder = internalQuery({
  args: { today: v.string(), limit: v.number() },
  handler: async (ctx, { today, limit }) => {
    const loans = await ctx.db
      .query("requests")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(limit);
    const result = [];
    for (const r of loans) {
      const key = reminderKey(r._id, today);
      const already = await ctx.db
        .query("automationActivity")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", key))
        .first();
      if (already) continue;
      const [borrower, lender, tool] = await Promise.all([
        ctx.db.get(r.borrowerId),
        ctx.db.get(r.lenderId),
        ctx.db.get(r.toolId),
      ]);
      if (!borrower?.email) continue;
      result.push({
        requestId: r._id,
        reminderKey: key,
        toolName: tool?.name ?? "the tool",
        dueDate: r.endDate,
        daysOverdue: daysBetween(r.endDate, today),
        borrower: { firstName: firstName(borrower.name), email: borrower.email },
        lender: { firstName: firstName(lender?.name ?? "your neighbour") },
      });
    }
    return result;
  },
});

/**
 * Idempotent write-back from n8n. The same idempotencyKey is stored once;
 * repeats return "duplicate" and change nothing. Convex mutations are
 * serializable, so two concurrent calls with the same key cannot both insert.
 */
export const recordActivity = internalMutation({
  args: {
    requestId: v.string(),
    idempotencyKey: v.string(),
    kind: v.union(...ACTIVITY_KINDS.map((k) => v.literal(k))),
    status: v.union(...ACTIVITY_STATUSES.map((s) => v.literal(s))),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<"created" | "duplicate" | "unknown_request"> => {
    const requestId = ctx.db.normalizeId("requests", args.requestId);
    if (!requestId || !(await ctx.db.get(requestId))) return "unknown_request";
    const existing = await ctx.db
      .query("automationActivity")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .first();
    if (existing) return "duplicate";
    await ctx.db.insert("automationActivity", {
      requestId,
      idempotencyKey: args.idempotencyKey,
      kind: args.kind,
      status: args.status,
      detail: args.detail,
      at: Date.now(),
    });
    return "created";
  },
});
