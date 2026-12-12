"use client";

import { useQuery } from "convex/react";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { api } from "@/convex/_generated/api";
import { Badge, Button, Card, Empty, Loading } from "./ui";

/** Signed-out view: tagline, read-only tool list (name + category only), sign-in. */
export default function PublicHome() {
  const tools = useQuery(api.tools.listPublic);
  const { isSignedIn } = useAuth();

  return (
    <>
      <section className="py-12 text-center sm:py-16">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Borrow the drill. Skip the shop.
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-stone-600">
          LendLoop lets neighbours lend each other the tools that sit in sheds most of the year.
          List what you own, ask for what you need, and give it back when you&apos;re done.
        </p>
        <div className="mt-6">
          <SignInButton mode="modal">
            <Button variant="primary" className="px-5 py-2.5 text-base">
              Sign in to borrow or lend
            </Button>
          </SignInButton>
        </div>
        {isSignedIn && (
          <p className="mx-auto mt-4 max-w-md text-sm text-amber-700">
            You are signed in, but the backend did not accept the session yet. If this persists,
            check that the Clerk JWT template named &ldquo;convex&rdquo; exists.
          </p>
        )}
      </section>

      <section aria-labelledby="available-heading">
        <h2 id="available-heading" className="mb-3 text-base font-semibold">
          Available right now
        </h2>
        {tools === undefined ? (
          <Loading />
        ) : tools.length === 0 ? (
          <Empty>No tools listed yet. Sign in and be the first.</Empty>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t) => (
              <li key={t.key}>
                <Card className="flex items-center justify-between gap-3">
                  <span className="font-medium">{t.name}</span>
                  <Badge>{t.category}</Badge>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
