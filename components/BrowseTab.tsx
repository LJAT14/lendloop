"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { CATEGORIES } from "@/convex/lib/constants";
import { addDays, todayUtc } from "@/convex/lib/dates";
import { formatRange, useRunner } from "@/lib/client";
import { Badge, Button, Card, Empty, ErrorText, inputClass, labelClass, Loading, TrustedBadge } from "./ui";

type Availability = "all" | "available" | "onLoan";
type ToolRow = FunctionReturnType<typeof api.tools.list>[number];

export default function BrowseTab({ isAdmin }: { isAdmin: boolean }) {
  const [availability, setAvailability] = useState<Availability>("all");
  const [category, setCategory] = useState("");
  const tools = useQuery(api.tools.list, { availability, category: category || undefined });

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <fieldset>
          <legend className={labelClass}>Availability</legend>
          <div className="inline-flex rounded-lg bg-stone-100 p-0.5">
            {(
              [
                ["all", "All"],
                ["available", "Available now"],
                ["onLoan", "On loan"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={availability === value}
                onClick={() => setAvailability(value)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                  availability === value ? "bg-white shadow-xs" : "text-stone-600 hover:text-stone-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="category-filter" className={labelClass}>
            Category
          </label>
          <select
            id="category-filter"
            className={inputClass}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>

      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>No tools match these filters.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id}>
              <ToolCard tool={t} isAdmin={isAdmin} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ToolCard({ tool, isAdmin }: { tool: ToolRow; isAdmin: boolean }) {
  const [asking, setAsking] = useState(false);
  const remove = useMutation(api.tools.remove);
  const { busy, error, run } = useRunner();

  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{tool.name}</h3>
          <p className="text-sm text-stone-500">
            {tool.category} · condition: {tool.condition}
          </p>
        </div>
        {tool.onLoan ? <Badge tone="amber">On loan</Badge> : <Badge tone="green">Available</Badge>}
      </div>

      {tool.description && <p className="text-sm text-stone-700">{tool.description}</p>}

      <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <span>Lent by {tool.isMine ? "you" : tool.owner.name}</span>
        {tool.owner.trustedLender && <TrustedBadge />}
      </div>

      {tool.booked.length > 0 && (
        <p className="text-xs text-stone-500">
          Booked: {tool.booked.map((b) => formatRange(b.startDate, b.endDate)).join(", ")}
        </p>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        {tool.isMine ? (
          <span className="text-sm text-stone-500">This is your listing.</span>
        ) : tool.requestedByMe ? (
          <Badge tone="blue">You have a pending request</Badge>
        ) : !asking ? (
          <Button variant="primary" onClick={() => setAsking(true)}>
            Ask to borrow
          </Button>
        ) : null}
        {isAdmin && !tool.isMine && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (confirm(`Remove "${tool.name}" for everyone? Pending requests will be declined.`)) {
                void run(() => remove({ toolId: tool._id }));
              }
            }}
          >
            Remove listing
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>

      {asking && <BorrowForm toolId={tool._id} onDone={() => setAsking(false)} />}
    </Card>
  );
}

function BorrowForm({ toolId, onDone }: { toolId: ToolRow["_id"]; onDone: () => void }) {
  const today = todayUtc();
  const [startDate, setStart] = useState(addDays(today, 1));
  const [endDate, setEnd] = useState(addDays(today, 3));
  const create = useMutation(api.requests.create);
  const { busy, error, run } = useRunner();

  return (
    <form
      className="rounded-lg bg-stone-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => create({ toolId, startDate, endDate }))) onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass} htmlFor={`start-${toolId}`}>
            From
          </label>
          <input
            id={`start-${toolId}`}
            type="date"
            required
            min={today}
            value={startDate}
            onChange={(e) => {
              setStart(e.target.value);
              if (e.target.value > endDate) setEnd(e.target.value);
            }}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={`end-${toolId}`}>
            Until (inclusive)
          </label>
          <input
            id={`end-${toolId}`}
            type="date"
            required
            min={startDate}
            value={endDate}
            onChange={(e) => setEnd(e.target.value)}
            className={inputClass}
          />
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Sending…" : "Send request"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <div className="mt-2">
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  );
}
