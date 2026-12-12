"use client";

import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { formatDateTime, formatRange } from "@/lib/client";
import { Badge, Card, TrustedBadge } from "./ui";

export type Loan = FunctionReturnType<typeof api.requests.myRequests>[number];
type Perspective = "borrower" | "lender" | "admin";

const statusTone = {
  pending: "blue",
  approved: "green",
  declined: "neutral",
  cancelled: "neutral",
  returned: "neutral",
} as const;

const statusLabel = {
  pending: "Pending",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  returned: "Returned",
} as const;

const eventLabel: Record<string, string> = {
  "request.created": "New request notice",
  "request.approved": "Approval notice",
  "request.declined": "Decline notice",
  "request.cancelled": "Cancellation notice",
  "request.returned": "Return receipt",
};

const activityLabel: Record<string, string> = {
  notification_sent: "Email sent",
  notification_failed: "Email could not be sent",
  notification_skipped: "Notification skipped",
  overdue_reminder_sent: "Overdue reminder sent",
  overdue_reminder_failed: "Overdue reminder failed",
};

type ActivityItem = { key: string; at: number; tone: "ok" | "error" | "info" | "pending"; text: string; detail?: string };

/** Merge outbox deliveries (Convex -> n8n) and n8n write-backs into one timeline. */
function timeline(loan: Loan): ActivityItem[] {
  const items: ActivityItem[] = [
    ...loan.deliveries.map((d): ActivityItem => {
      const label = eventLabel[d.type] ?? d.type;
      if (d.state === "delivered") {
        return { key: d._id, at: d.at, tone: "ok", text: `${label} handed to n8n` };
      }
      if (d.state === "failed") {
        return { key: d._id, at: d.at, tone: "error", text: `${label} failed after ${d.attempts} tries` };
      }
      return {
        key: d._id,
        at: d.at,
        tone: "pending",
        text: d.attempts > 0 ? `${label} retrying (${d.attempts} tries so far)` : `${label} queued`,
      };
    }),
    ...loan.activity.map(
      (a): ActivityItem => ({
        key: a._id,
        at: a.at,
        tone: a.status,
        text: activityLabel[a.kind] ?? a.kind,
        detail: a.detail,
      }),
    ),
  ];
  return items.sort((a, b) => b.at - a.at).slice(0, 6);
}

const dot = {
  ok: "bg-emerald-500",
  error: "bg-red-500",
  info: "bg-stone-400",
  pending: "bg-amber-400",
};

export default function LoanCard({
  loan,
  perspective,
  actions,
}: {
  loan: Loan;
  perspective: Perspective;
  actions?: ReactNode;
}) {
  const items = timeline(loan);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">
            {loan.tool?.name ?? "Deleted tool"}
            {loan.tool?.removed && <span className="ml-2 text-xs font-normal text-stone-500">(listing removed)</span>}
          </h3>
          <p className="text-sm text-stone-600">{formatRange(loan.startDate, loan.endDate)}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {loan.overdue && <Badge tone="red">Overdue</Badge>}
          <Badge tone={statusTone[loan.status]}>{statusLabel[loan.status]}</Badge>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-stone-600">
        {perspective !== "borrower" && <span>Borrower: {loan.borrower.name}</span>}
        {perspective !== "lender" && (
          <span className="inline-flex items-center gap-1.5">
            Lender: {loan.lender.name} {loan.lender.trustedLender && <TrustedBadge />}
          </span>
        )}
        {loan.returnedAt && <span>Returned {formatDateTime(loan.returnedAt)}</span>}
      </div>

      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}

      {items.length > 0 && (
        <details className="mt-3 border-t border-stone-100 pt-2">
          <summary className="cursor-pointer text-xs font-medium text-stone-500 hover:text-stone-800">
            Automation activity ({items.length})
          </summary>
          <ol className="mt-2 space-y-1">
            {items.map((i) => (
              <li key={i.key} className="flex items-start gap-2 text-xs text-stone-600">
                <span className={`mt-1 size-2 shrink-0 rounded-full ${dot[i.tone]}`} aria-hidden />
                <span className="flex-1">
                  {i.text}
                  {i.detail && <span className="text-stone-400"> · {i.detail}</span>}
                </span>
                <time className="shrink-0 text-stone-400">{formatDateTime(i.at)}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
    </Card>
  );
}
