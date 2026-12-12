"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { todayUtc } from "@/convex/lib/dates";
import { useRunner } from "@/lib/client";
import LoanCard, { type Loan } from "./LoanCard";
import { Button, Empty, ErrorText, Loading, SectionTitle } from "./ui";

const isOpen = (l: Loan) => l.status === "pending" || l.status === "approved";

function Split({
  loans,
  render,
  emptyText,
}: {
  loans: Loan[] | undefined;
  render: (l: Loan) => React.ReactNode;
  emptyText: string;
}) {
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>{emptyText}</Empty>;
  const open = loans.filter(isOpen);
  const past = loans.filter((l) => !isOpen(l));
  return (
    <div className="space-y-8">
      <section>
        <SectionTitle>Open</SectionTitle>
        {open.length === 0 ? (
          <Empty>Nothing open right now.</Empty>
        ) : (
          <ul className="space-y-3">{open.map((l) => <li key={l._id}>{render(l)}</li>)}</ul>
        )}
      </section>
      {past.length > 0 && (
        <section>
          <SectionTitle>History</SectionTitle>
          <ul className="space-y-3">{past.map((l) => <li key={l._id}>{render(l)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

export function MyRequestsTab() {
  const loans = useQuery(api.requests.myRequests);
  return (
    <Split
      loans={loans}
      emptyText="You have not asked to borrow anything yet. Find a tool under Browse."
      render={(l) => <BorrowerCard loan={l} />}
    />
  );
}

function BorrowerCard({ loan }: { loan: Loan }) {
  const cancel = useMutation(api.requests.cancel);
  const { busy, error, run } = useRunner();
  const canCancel =
    loan.status === "pending" || (loan.status === "approved" && loan.startDate > todayUtc());
  return (
    <LoanCard
      loan={loan}
      perspective="borrower"
      actions={
        canCancel ? (
          <>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void run(() => cancel({ requestId: loan._id }))}
            >
              {loan.status === "pending" ? "Cancel request" : "Cancel booking"}
            </Button>
            <ErrorText>{error}</ErrorText>
          </>
        ) : undefined
      }
    />
  );
}

export function IncomingTab() {
  const loans = useQuery(api.requests.incoming);
  return (
    <Split
      loans={loans}
      emptyText="Nobody has asked to borrow your tools yet."
      render={(l) => <LenderCard loan={l} perspective="lender" />}
    />
  );
}

/** Lender actions. Also used by the admin view, where only "mark returned" applies. */
export function LenderCard({ loan, perspective }: { loan: Loan; perspective: "lender" | "admin" }) {
  const approve = useMutation(api.requests.approve);
  const decline = useMutation(api.requests.decline);
  const markReturned = useMutation(api.requests.markReturned);
  const { busy, error, run } = useRunner();

  let actions: React.ReactNode = null;
  if (loan.status === "pending" && perspective === "lender") {
    actions = (
      <>
        <Button variant="primary" disabled={busy} onClick={() => void run(() => approve({ requestId: loan._id }))}>
          Approve
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void run(() => decline({ requestId: loan._id }))}>
          Decline
        </Button>
      </>
    );
  } else if (loan.status === "approved") {
    actions = (
      <Button
        variant={loan.overdue ? "primary" : "secondary"}
        disabled={busy}
        onClick={() => void run(() => markReturned({ requestId: loan._id }))}
      >
        Mark returned
      </Button>
    );
  }

  return (
    <LoanCard
      loan={loan}
      perspective={perspective}
      actions={
        actions && (
          <>
            {actions}
            <ErrorText>{error}</ErrorText>
          </>
        )
      }
    />
  );
}
