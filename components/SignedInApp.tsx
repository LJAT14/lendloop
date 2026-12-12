"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/client";
import { ErrorText, Loading, TrustedBadge } from "./ui";
import BrowseTab from "./BrowseTab";
import MyListingsTab from "./MyListingsTab";
import { IncomingTab, MyRequestsTab } from "./LoansTabs";
import AdminTab from "./AdminTab";

type TabId = "browse" | "listings" | "requests" | "incoming" | "admin";

export default function SignedInApp() {
  // Create or refresh this user's row before any other query runs.
  const ensure = useMutation(api.users.ensure);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ensure()
      .then(() => !cancelled && setReady(true))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [ensure]);

  if (error) return <div className="py-10"><ErrorText>{error}</ErrorText></div>;
  if (!ready) return <Loading label="Setting up your account…" />;
  return <Dashboard />;
}

function Dashboard() {
  const me = useQuery(api.users.me);
  const incoming = useQuery(api.requests.incoming);
  const [tab, setTab] = useState<TabId>("browse");

  if (me === undefined) return <Loading />;
  if (me === null) return <ErrorText>Your account could not be loaded. Refresh to try again.</ErrorText>;

  const pendingIncoming = incoming?.filter((r) => r.status === "pending").length ?? 0;
  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: "browse", label: "Browse" },
    { id: "listings", label: "My listings" },
    { id: "requests", label: "My requests" },
    { id: "incoming", label: "Incoming", count: pendingIncoming },
    ...(me.role === "admin" ? [{ id: "admin" as const, label: "Admin" }] : []),
  ];

  return (
    <div className="pt-6">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <p className="text-sm text-stone-600">
          Hi, <span className="font-medium text-stone-900">{me.name}</span>
        </p>
        {me.trustedLender && <TrustedBadge />}
        {me.role === "admin" && (
          <span className="rounded-full bg-stone-900 px-2 py-0.5 text-xs font-medium text-white">
            Admin
          </span>
        )}
      </div>

      <nav aria-label="Sections" className="mb-6 overflow-x-auto border-b border-stone-200">
        <ul className="flex gap-1" role="tablist">
          {tabs.map((t) => (
            <li key={t.id}>
              <button
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                  tab === t.id
                    ? "border-brand-700 text-brand-800"
                    : "border-transparent text-stone-500 hover:text-stone-800"
                }`}
              >
                {t.label}
                {!!t.count && (
                  <span className="rounded-full bg-brand-700 px-1.5 text-xs text-white">{t.count}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div role="tabpanel">
        {tab === "browse" && <BrowseTab isAdmin={me.role === "admin"} />}
        {tab === "listings" && <MyListingsTab />}
        {tab === "requests" && <MyRequestsTab />}
        {tab === "incoming" && <IncomingTab />}
        {tab === "admin" && me.role === "admin" && <AdminTab />}
      </div>
    </div>
  );
}
