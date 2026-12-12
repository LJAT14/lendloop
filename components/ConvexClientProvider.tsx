"use client";

import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useAuth } from "@clerk/nextjs";

const url = process.env.NEXT_PUBLIC_CONVEX_URL;
const convex = url ? new ConvexReactClient(url) : null;

export default function ConvexClientProvider({ children }: { children: React.ReactNode }) {
  if (!convex) {
    return (
      <main className="mx-auto max-w-xl p-8">
        <h1 className="text-lg font-semibold">LendLoop is not configured</h1>
        <p className="mt-2 text-stone-600">
          Set <code>NEXT_PUBLIC_CONVEX_URL</code> in <code>.env.local</code> (running{" "}
          <code>npx convex dev</code> writes it for you), then restart the dev server.
        </p>
      </main>
    );
  }
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      {children}
    </ConvexProviderWithClerk>
  );
}
