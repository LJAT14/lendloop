import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { isOnLoan, userSummary } from "./lib/views";
import { todayUtc } from "./lib/dates";
import { CATEGORIES } from "./lib/constants";
import { enqueueRequestEvent } from "./lib/outbox";

export { CATEGORIES };

const condition = v.union(v.literal("new"), v.literal("good"), v.literal("fair"), v.literal("worn"));

function clean(s: string, field: string, max: number, min = 1) {
  const t = s.trim();
  if (t.length < min || t.length > max) {
    throw new ConvexError(`${field} must be between ${min} and ${max} characters.`);
  }
  return t;
}

/**
 * Public, signed-out list. Returns ONLY name and category: no owner, no
 * description, no condition, no ids beyond what React needs as a key.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .order("desc")
      .take(100);
    const result: { key: string; name: string; category: string }[] = [];
    for (const t of tools) {
      if (!(await isOnLoan(ctx, t._id))) {
        result.push({ key: t._id, name: t.name, category: t.category });
      }
    }
    return result;
  },
});

/** Signed-in browse view with an availability filter. */
export const list = query({
  args: {
    availability: v.union(v.literal("all"), v.literal("available"), v.literal("onLoan")),
    category: v.optional(v.string()),
  },
  handler: async (ctx, { availability, category }) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .order("desc")
      .take(200);
    const myPending = new Set(
      (
        await ctx.db
          .query("requests")
          .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
          .collect()
      )
        .filter((r) => r.status === "pending")
        .map((r) => r.toolId),
    );
    const today = todayUtc();
    const rows = [];
    for (const t of tools) {
      if (category && t.category !== category) continue;
      const onLoan = await isOnLoan(ctx, t._id, today);
      if (availability === "available" && onLoan) continue;
      if (availability === "onLoan" && !onLoan) continue;
      // Booked date ranges (no borrower identity) so people can pick free dates.
      const booked = (
        await ctx.db
          .query("requests")
          .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "approved"))
          .collect()
      )
        .map((r) => ({ startDate: r.startDate, endDate: r.endDate < today ? today : r.endDate }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      rows.push({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        onLoan,
        booked,
        requestedByMe: myPending.has(t._id),
        isMine: t.ownerId === me._id,
        owner: await userSummary(ctx, t.ownerId),
      });
    }
    return rows;
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    const rows = [];
    for (const t of tools) {
      if (t.removed) continue;
      rows.push({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        onLoan: await isOnLoan(ctx, t._id),
      });
    }
    return rows;
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: v.string(),
    condition,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    if (!(CATEGORIES as readonly string[]).includes(args.category)) {
      throw new ConvexError("Unknown category.");
    }
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: clean(args.name, "Name", 80, 2),
      category: args.category,
      condition: args.condition,
      description: clean(args.description, "Description", 1000, 0),
      removed: false,
    });
  },
});

/**
 * Owners can remove their own listing when it is not out on loan.
 * Admins can remove any listing. Open requests are declined and the
 * borrowers notified.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError("Listing not found.");
    const isAdmin = me.role === "admin";
    if (tool.ownerId !== me._id && !isAdmin) {
      throw new ConvexError("You can only remove your own listings.");
    }
    if (!isAdmin && (await isOnLoan(ctx, toolId))) {
      throw new ConvexError("This tool is out on loan. Mark it returned first.");
    }
    await ctx.db.patch(toolId, { removed: true, removedBy: me._id });

    const pending = await ctx.db
      .query("requests")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    const lender = await ctx.db.get(tool.ownerId);
    for (const r of pending) {
      await ctx.db.patch(r._id, { status: "declined" });
      const borrower = await ctx.db.get(r.borrowerId);
      if (borrower) {
        await enqueueRequestEvent(
          ctx,
          "request.declined",
          { ...r, status: "declined" },
          borrower,
          tool,
          lender?.name ?? "The lender",
        );
      }
    }
  },
});
