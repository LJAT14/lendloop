import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireUser } from "./lib/auth";
import { daysBetween, isIsoDate, rangesOverlap, todayUtc } from "./lib/dates";
import { enqueueRequestEvent, type RequestEventType } from "./lib/outbox";
import { loanView } from "./lib/views";

// Guard rails against mistakes and abuse.
const MAX_LOAN_DAYS = 30;
const MAX_ADVANCE_DAYS = 180;
const MAX_OPEN_REQUESTS = 20;

type Status = Doc<"requests">["status"];

/**
 * An approved loan that is overdue still has the tool, so it blocks every day
 * up to today, not only up to its due date.
 */
function blockedUntil(loan: Doc<"requests">, today: string): string {
  return loan.endDate < today ? today : loan.endDate;
}

async function approvedLoans(ctx: MutationCtx, toolId: Id<"tools">) {
  return await ctx.db
    .query("requests")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

async function loadRequest(ctx: MutationCtx, requestId: Id<"requests">) {
  const r = await ctx.db.get(requestId);
  if (!r) throw new ConvexError("Request not found.");
  return r;
}

function expectStatus(r: Doc<"requests">, allowed: Status[], action: string) {
  if (!allowed.includes(r.status)) {
    throw new ConvexError(`Cannot ${action} a request that is ${r.status}.`);
  }
}

/**
 * Change a request's status and queue the notification in the same
 * transaction. The recipient is the person who did NOT act.
 */
async function transition(
  ctx: MutationCtx,
  r: Doc<"requests">,
  status: Status,
  type: RequestEventType,
  recipientId: Id<"users">,
  counterpartId: Id<"users">,
  extra: Partial<Doc<"requests">> = {},
) {
  await ctx.db.patch(r._id, { status, ...extra });
  const updated = { ...r, status, ...extra };
  const [recipient, counterpart, tool] = await Promise.all([
    ctx.db.get(recipientId),
    ctx.db.get(counterpartId),
    ctx.db.get(r.toolId),
  ]);
  if (recipient && tool) {
    await enqueueRequestEvent(ctx, type, updated, recipient, tool, counterpart?.name ?? "A neighbour");
  }
}

export const create = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError("This listing is no longer available.");
    if (tool.ownerId === me._id) throw new ConvexError("You cannot borrow your own tool.");

    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      throw new ConvexError("Dates must be valid dates (YYYY-MM-DD).");
    }
    const today = todayUtc();
    if (startDate < today) throw new ConvexError("The start date cannot be in the past.");
    if (endDate < startDate) throw new ConvexError("The end date must be on or after the start date.");
    if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
      throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
    }
    if (daysBetween(today, startDate) > MAX_ADVANCE_DAYS) {
      throw new ConvexError(`You can book at most ${MAX_ADVANCE_DAYS} days ahead.`);
    }

    for (const loan of await approvedLoans(ctx, toolId)) {
      if (rangesOverlap(startDate, endDate, loan.startDate, blockedUntil(loan, today))) {
        throw new ConvexError("The tool is already booked for some of those dates.");
      }
    }

    const mine = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .collect();
    const myPending = mine.filter((r) => r.status === "pending");
    if (myPending.some((r) => r.toolId === toolId)) {
      throw new ConvexError("You already have a pending request for this tool.");
    }
    if (myPending.length >= MAX_OPEN_REQUESTS) {
      throw new ConvexError("You have too many pending requests. Cancel some first.");
    }

    const requestId = await ctx.db.insert("requests", {
      toolId,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "pending",
    });
    const request = (await ctx.db.get(requestId))!;
    const lender = await ctx.db.get(tool.ownerId);
    if (lender) {
      await enqueueRequestEvent(ctx, "request.created", request, lender, tool, me.name);
    }
    return requestId;
  },
});

/** Lender only. Approving also declines any other pending request that overlaps. */
export const approve = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const me = await requireUser(ctx);
    const r = await loadRequest(ctx, requestId);
    if (r.lenderId !== me._id) throw new ConvexError("Only the lender can approve this request.");
    expectStatus(r, ["pending"], "approve");
    const tool = await ctx.db.get(r.toolId);
    if (!tool || tool.removed) throw new ConvexError("This listing has been removed.");

    const today = todayUtc();
    if (r.endDate < today) {
      throw new ConvexError("This request's dates have already passed. Decline it instead.");
    }
    for (const loan of await approvedLoans(ctx, r.toolId)) {
      if (rangesOverlap(r.startDate, r.endDate, loan.startDate, blockedUntil(loan, today))) {
        throw new ConvexError("These dates overlap a loan you have already approved.");
      }
    }

    await transition(ctx, r, "approved", "request.approved", r.borrowerId, r.lenderId);

    const otherPending = await ctx.db
      .query("requests")
      .withIndex("by_tool_status", (q) => q.eq("toolId", r.toolId).eq("status", "pending"))
      .collect();
    for (const other of otherPending) {
      if (other._id === r._id) continue;
      if (rangesOverlap(r.startDate, r.endDate, other.startDate, other.endDate)) {
        await transition(ctx, other, "declined", "request.declined", other.borrowerId, other.lenderId);
      }
    }
  },
});

export const decline = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const me = await requireUser(ctx);
    const r = await loadRequest(ctx, requestId);
    if (r.lenderId !== me._id) throw new ConvexError("Only the lender can decline this request.");
    expectStatus(r, ["pending"], "decline");
    await transition(ctx, r, "declined", "request.declined", r.borrowerId, r.lenderId);
  },
});

/** Borrower only: a pending request, or an approved one that has not started yet. */
export const cancel = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const me = await requireUser(ctx);
    const r = await loadRequest(ctx, requestId);
    if (r.borrowerId !== me._id) throw new ConvexError("Only the borrower can cancel this request.");
    expectStatus(r, ["pending", "approved"], "cancel");
    if (r.status === "approved" && r.startDate <= todayUtc()) {
      throw new ConvexError("This loan has already started. Ask the lender to mark it returned.");
    }
    await transition(ctx, r, "cancelled", "request.cancelled", r.lenderId, r.borrowerId);
  },
});

/** Lender or admin. Ends an approved loan. */
export const markReturned = mutation({
  args: { requestId: v.id("requests") },
  handler: async (ctx, { requestId }) => {
    const me = await requireUser(ctx);
    const r = await loadRequest(ctx, requestId);
    if (r.lenderId !== me._id && me.role !== "admin") {
      throw new ConvexError("Only the lender can mark this loan returned.");
    }
    expectStatus(r, ["approved"], "mark returned");
    await transition(ctx, r, "returned", "request.returned", r.borrowerId, r.lenderId, {
      returnedAt: Date.now(),
    });
  },
});

/** Requests I made as a borrower. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const rows = await ctx.db
      .query("requests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(rows.map((r) => loanView(ctx, r)));
  },
});

/** Requests on my tools, as a lender. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const rows = await ctx.db
      .query("requests")
      .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(rows.map((r) => loanView(ctx, r)));
  },
});
