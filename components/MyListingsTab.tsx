"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { CATEGORIES, CONDITIONS, type Condition } from "@/convex/lib/constants";
import { useRunner } from "@/lib/client";
import { Badge, Button, Card, Empty, ErrorText, inputClass, labelClass, Loading, SectionTitle } from "./ui";

export default function MyListingsTab() {
  const tools = useQuery(api.tools.mine);
  return (
    <div className="grid gap-8 lg:grid-cols-[22rem_1fr]">
      <section>
        <SectionTitle hint="Neighbours see the name and category before signing in, and the rest after.">
          List a tool
        </SectionTitle>
        <AddToolForm />
      </section>
      <section>
        <SectionTitle>Your listings</SectionTitle>
        {tools === undefined ? (
          <Loading />
        ) : tools.length === 0 ? (
          <Empty>You have not listed anything yet.</Empty>
        ) : (
          <ul className="space-y-3">
            {tools.map((t) => (
              <li key={t._id}>
                <ListingRow tool={t} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ListingRow({ tool }: { tool: FunctionReturnType<typeof api.tools.mine>[number] }) {
  const remove = useMutation(api.tools.remove);
  const { busy, error, run } = useRunner();
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{tool.name}</h3>
          <p className="text-sm text-stone-500">
            {tool.category} · condition: {tool.condition}
          </p>
          {tool.description && <p className="mt-1 text-sm text-stone-700">{tool.description}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {tool.onLoan ? <Badge tone="amber">On loan</Badge> : <Badge tone="green">Available</Badge>}
          <Button
            variant="danger"
            disabled={busy || tool.onLoan}
            title={tool.onLoan ? "Mark the loan returned before removing" : undefined}
            onClick={() => {
              if (confirm(`Remove "${tool.name}"? Pending requests will be declined.`)) {
                void run(() => remove({ toolId: tool._id }));
              }
            }}
          >
            Remove
          </Button>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function AddToolForm() {
  const create = useMutation(api.tools.create);
  const { busy, error, run } = useRunner();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [condition, setCondition] = useState<Condition>("good");
  const [description, setDescription] = useState("");
  const [saved, setSaved] = useState(false);

  return (
    <Card>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaved(false);
          const ok = await run(() => create({ name, category, condition, description }));
          if (ok) {
            setName("");
            setDescription("");
            setSaved(true);
          }
        }}
      >
        <div>
          <label htmlFor="tool-name" className={labelClass}>
            Name
          </label>
          <input
            id="tool-name"
            className={inputClass}
            required
            minLength={2}
            maxLength={80}
            placeholder="e.g. Cordless drill"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="tool-category" className={labelClass}>
              Category
            </label>
            <select
              id="tool-category"
              className={inputClass}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="tool-condition" className={labelClass}>
              Condition
            </label>
            <select
              id="tool-condition"
              className={inputClass}
              value={condition}
              onChange={(e) => setCondition(e.target.value as Condition)}
            >
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {c[0].toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="tool-description" className={labelClass}>
            Description
          </label>
          <textarea
            id="tool-description"
            className={inputClass}
            rows={3}
            maxLength={1000}
            placeholder="Anything a borrower should know: batteries, accessories, pickup."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <p className="mt-1 text-xs text-stone-500">
            Please don&apos;t include your address or phone number here.
          </p>
        </div>
        <Button type="submit" variant="primary" disabled={busy} className="w-full">
          {busy ? "Saving…" : "Add listing"}
        </Button>
        <ErrorText>{error}</ErrorText>
        {saved && <p className="text-sm text-emerald-700">Listed. Neighbours can see it now.</p>}
      </form>
    </Card>
  );
}
