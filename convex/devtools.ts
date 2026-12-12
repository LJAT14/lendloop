import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { addDays } from "./lib/dates";

/**
 * Testing aid for the overdue-reminder workflow: shift an approved loan's dates
 * back so it is overdue. Internal, so it cannot be called from the browser,
 * only from the CLI or dashboard by someone with deployment access:
 *   npx convex run devtools:backdateLoan '{"requestId":"<id>","days":5}'
 */
export const backdateLoan = internalMutation({
  args: { requestId: v.id("requests"), days: v.number() },
  handler: async (ctx, { requestId, days }) => {
    const r = await ctx.db.get(requestId);
    if (!r) throw new Error("Request not found.");
    if (r.status !== "approved") throw new Error("Only approved loans can be backdated.");
    const startDate = addDays(r.startDate, -days);
    const endDate = addDays(r.endDate, -days);
    await ctx.db.patch(requestId, { startDate, endDate });
    return { startDate, endDate };
  },
});
