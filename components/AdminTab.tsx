"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { formatDateTime, useRunner } from "@/lib/client";
import { LenderCard } from "./LoansTabs";
import { Badge, Button, Card, Empty, ErrorText, inputClass, Loading, SectionTitle } from "./ui";

type Status = Doc<"requests">["status"];

export default function AdminTab() {
  return (
    <div className="space-y-10">
      <FailedDeliveries />
      <Users />
      <AllLoans />
    </div>
  );
}

function FailedDeliveries() {
  const events = useQuery(api.admin.failedEvents);
  const retry = useMutation(api.admin.retryEvent);
  const { busy, error, run } = useRunner();
  return (
    <section>
      <SectionTitle hint="Webhooks to n8n that are retrying or gave up. Failed ones can be sent again.">
        Notification deliveries needing attention
      </SectionTitle>
      {events === undefined ? (
        <Loading />
      ) : events.length === 0 ? (
        <Empty>All notifications were delivered.</Empty>
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {events.map((e) => (
            <div key={e._id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <Badge tone={e.state === "failed" ? "red" : "amber"}>
                {e.state === "failed" ? "Failed" : "Retrying"}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {e.type} · {e.toolName ?? "unknown tool"}
                </p>
                <p className="truncate text-stone-500">
                  {e.attempts} tries · {formatDateTime(e.createdAt)}
                  {e.lastError && ` · ${e.lastError}`}
                </p>
              </div>
              {e.state === "failed" && (
                <Button disabled={busy} onClick={() => void run(() => retry({ outboundId: e._id }))}>
                  Retry
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

function Users() {
  const users = useQuery(api.admin.listUsers);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const { busy, error, run } = useRunner();
  return (
    <section>
      <SectionTitle hint="Emails are masked. Admin rights are granted from the Convex CLI, not here.">
        Members
      </SectionTitle>
      {users === undefined ? (
        <Loading />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 text-xs uppercase text-stone-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Listings</th>
                <th className="px-4 py-2 font-medium">Trusted Lender</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {users.map((u) => (
                <tr key={u._id}>
                  <td className="px-4 py-2">
                    {u.name} {u.role === "admin" && <Badge>admin</Badge>}
                  </td>
                  <td className="px-4 py-2 text-stone-500">{u.email ?? "none"}</td>
                  <td className="px-4 py-2">{u.listings}</td>
                  <td className="px-4 py-2">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-700"
                        checked={u.trustedLender}
                        disabled={busy}
                        onChange={(e) =>
                          void run(() => setTrusted({ userId: u._id, trusted: e.target.checked }))
                        }
                      />
                      <span className="sr-only">Trusted Lender: {u.name}</span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

function AllLoans() {
  const [status, setStatus] = useState<Status | "">("");
  const loans = useQuery(api.admin.allLoans, { status: status || undefined });
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <SectionTitle hint="Every request and loan. Admins can mark any loan returned.">All loans</SectionTitle>
        <select
          aria-label="Filter by status"
          className={`${inputClass} w-auto`}
          value={status}
          onChange={(e) => setStatus(e.target.value as Status | "")}
        >
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved (active)</option>
          <option value="returned">Returned</option>
          <option value="declined">Declined</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>No loans with this status.</Empty>
      ) : (
        <ul className="space-y-3">
          {loans.map((l) => (
            <li key={l._id}>
              <LenderCard loan={l} perspective="admin" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
