import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const requestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"), // approved = an active loan
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export default defineSchema({
  // Mirror of the Clerk user. Only what the app needs: a display name, an email
  // for notifications, a role and the Trusted Lender flag.
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role: v.union(v.literal("user"), v.literal("admin")),
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: v.string(),
    condition: v.union(
      v.literal("new"),
      v.literal("good"),
      v.literal("fair"),
      v.literal("worn"),
    ),
    description: v.string(),
    // Soft delete: removed listings keep their loan history intact.
    removed: v.boolean(),
    removedBy: v.optional(v.id("users")),
  })
    .index("by_owner", ["ownerId"])
    .index("by_removed", ["removed"]),

  // A borrow request. Once approved it is the loan itself.
  requests: defineTable({
    toolId: v.id("tools"),
    borrowerId: v.id("users"),
    lenderId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD, inclusive due date
    status: requestStatus,
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_end", ["status", "endDate"]),

  // Transactional outbox for Convex -> n8n webhooks. Written in the same
  // mutation as the status change, delivered by a scheduled action with retries.
  outboundEvents: defineTable({
    // The row's _id doubles as the eventId sent to n8n for de-duplication.
    type: v.string(),
    requestId: v.id("requests"),
    payload: v.string(), // exact JSON body that gets signed
    state: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
    ),
    attempts: v.number(),
    lastError: v.optional(v.string()),
  })
    .index("by_request", ["requestId"])
    .index("by_state", ["state"]),

  // Activity log shown on each loan. idempotencyKey makes n8n write-backs safe
  // to repeat: the same key is only ever stored once.
  automationActivity: defineTable({
    requestId: v.id("requests"),
    idempotencyKey: v.string(),
    kind: v.string(),
    status: v.union(v.literal("ok"), v.literal("error"), v.literal("info")),
    detail: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_request", ["requestId"]),
});
