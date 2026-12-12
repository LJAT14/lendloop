import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdmin } from "./lib/auth";
import { loanView } from "./lib/views";
import { requestStatus } from "./schema";

/** "jane.doe@example.com" -> "j•••@example.com". Enough to tell users apart. */
function maskEmail(email: string | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}•••${email.slice(at)}`;
}

/** Every loan and request, newest first, optionally filtered by status. */
export const allLoans = query({
  args: { status: v.optional(requestStatus) },
  handler: async (ctx, { status }) => {
    await requireAdmin(ctx);
    const rows = status
      ? await ctx.db
          .query("requests")
          .withIndex("by_status_end", (q) => q.eq("status", status))
          .order("desc")
          .take(200)
      : await ctx.db.query("requests").order("desc").take(200);
    return await Promise.all(rows.map((r) => loanView(ctx, r)));
  },
});

/** Users for the Trusted Lender toggle. Emails are masked: admins do not need them. */
export const listUsers = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(500);
    return await Promise.all(
      users.map(async (u) => {
        const tools = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", u._id))
          .collect();
        return {
          _id: u._id,
          name: u.name,
          email: maskEmail(u.email),
          role: u.role,
          trustedLender: u.trustedLender,
          listings: tools.filter((t) => !t.removed).length,
        };
      }),
    );
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("User not found.");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/**
 * Webhook deliveries that gave up, and ones still retrying. The payload (which
 * holds an email address) is never returned, only metadata and the error.
 */
export const failedEvents = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("outboundEvents")
      .withIndex("by_state", (q) => q.eq("state", "failed"))
      .order("desc")
      .take(100);
    const pending = await ctx.db
      .query("outboundEvents")
      .withIndex("by_state", (q) => q.eq("state", "pending"))
      .order("desc")
      .take(100);
    const retrying = pending.filter((e) => e.attempts > 0);
    return await Promise.all(
      [...failed, ...retrying].map(async (e) => {
        const request = await ctx.db.get(e.requestId);
        const tool = request ? await ctx.db.get(request.toolId) : null;
        return {
          _id: e._id,
          type: e.type,
          state: e.state,
          attempts: e.attempts,
          lastError: e.lastError ?? null,
          createdAt: e._creationTime,
          toolName: tool?.name ?? null,
        };
      }),
    );
  },
});

/** Re-queue a failed delivery. Same eventId, so n8n still de-duplicates it. */
export const retryEvent = mutation({
  args: { outboundId: v.id("outboundEvents") },
  handler: async (ctx, { outboundId }) => {
    await requireAdmin(ctx);
    const event = await ctx.db.get(outboundId);
    if (!event) throw new ConvexError("Event not found.");
    if (event.state !== "failed") throw new ConvexError("Only failed events can be retried.");
    await ctx.db.patch(outboundId, { state: "pending", attempts: 0, lastError: undefined });
    await ctx.scheduler.runAfter(0, internal.events.deliver, { outboundId });
  },
});
