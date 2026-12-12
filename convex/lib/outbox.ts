import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";

export type RequestEventType =
  | "request.created"
  | "request.approved"
  | "request.declined"
  | "request.cancelled"
  | "request.returned";

/**
 * Queue a notification for n8n in the same transaction as the status change.
 * If the mutation rolls back, the event is never sent; if it commits, the
 * scheduled delivery (with retries) is guaranteed to run.
 *
 * Data minimisation: the payload carries only what the email needs: the
 * recipient's first name and email, the tool name, dates and status. No
 * descriptions, no other user's email, no internal user ids.
 */
export async function enqueueRequestEvent(
  ctx: MutationCtx,
  type: RequestEventType,
  request: Doc<"requests">,
  recipient: Doc<"users">,
  tool: Doc<"tools">,
  counterpartName: string,
) {
  if (!recipient.email) {
    await ctx.db.insert("automationActivity", {
      requestId: request._id,
      idempotencyKey: `skip:${type}:${request._id}:${Date.now()}`,
      kind: "notification_skipped",
      status: "info",
      detail: "Recipient has no email address on file.",
      at: Date.now(),
    });
    return;
  }
  const id = await ctx.db.insert("outboundEvents", {
    type,
    requestId: request._id,
    payload: "",
    state: "pending",
    attempts: 0,
  });
  const payload = JSON.stringify({
    eventId: id,
    type,
    occurredAt: new Date().toISOString(),
    request: {
      id: request._id,
      status: request.status,
      startDate: request.startDate,
      endDate: request.endDate,
    },
    tool: { name: tool.name },
    recipient: { firstName: firstName(recipient.name), email: recipient.email },
    counterpart: { firstName: firstName(counterpartName) },
  });
  await ctx.db.patch(id, { payload });
  await ctx.scheduler.runAfter(0, internal.events.deliver, { outboundId: id });
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}
