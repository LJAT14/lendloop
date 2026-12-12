import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { todayUtc } from "./dates";

/** Public-facing user info: display name and badge only, never email. */
export async function userSummary(ctx: QueryCtx, id: Id<"users">) {
  const u = await ctx.db.get(id);
  return u
    ? { name: u.name, trustedLender: u.trustedLender }
    : { name: "Former member", trustedLender: false };
}

/** A tool is "on loan" when an approved, unreturned loan has already started. */
export async function isOnLoan(ctx: QueryCtx, toolId: Id<"tools">, today = todayUtc()) {
  const approved = await ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.some((r) => r.startDate <= today);
}

/** Everything a loan card needs, including recent automation activity (bonus). */
export async function loanView(ctx: QueryCtx, r: Doc<"requests">) {
  const today = todayUtc();
  const tool = await ctx.db.get(r.toolId);
  const activity = await ctx.db
    .query("automationActivity")
    .withIndex("by_request", (q) => q.eq("requestId", r._id))
    .order("desc")
    .take(5);
  const outbound = await ctx.db
    .query("outboundEvents")
    .withIndex("by_request", (q) => q.eq("requestId", r._id))
    .order("desc")
    .take(5);
  return {
    _id: r._id,
    _creationTime: r._creationTime,
    status: r.status,
    startDate: r.startDate,
    endDate: r.endDate,
    returnedAt: r.returnedAt,
    overdue: r.status === "approved" && r.endDate < today,
    tool: tool
      ? { _id: tool._id, name: tool.name, category: tool.category, removed: tool.removed }
      : null,
    borrower: await userSummary(ctx, r.borrowerId),
    lender: await userSummary(ctx, r.lenderId),
    activity: activity.map((a) => ({
      _id: a._id,
      kind: a.kind,
      status: a.status,
      detail: a.detail,
      at: a.at,
    })),
    deliveries: outbound.map((o) => ({
      _id: o._id,
      type: o.type,
      state: o.state,
      attempts: o.attempts,
      at: o._creationTime,
    })),
  };
}
