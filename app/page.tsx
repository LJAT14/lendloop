"use client";

import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import Header from "@/components/Header";
import PublicHome from "@/components/PublicHome";
import SignedInApp from "@/components/SignedInApp";
import { Loading } from "@/components/ui";

export default function Home() {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl px-4 pb-16 sm:px-6">
        <AuthLoading>
          <Loading />
        </AuthLoading>
        <Unauthenticated>
          <PublicHome />
        </Unauthenticated>
        <Authenticated>
          <SignedInApp />
        </Authenticated>
      </main>
    </>
  );
}
