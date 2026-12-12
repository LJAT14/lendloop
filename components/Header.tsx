"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { Button } from "./ui";

export default function Header() {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
        <a href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-lg bg-brand-700 text-sm text-white"
          >
            ⟳
          </span>
          LendLoop
        </a>
        <Show when="signed-out">
          <SignInButton mode="modal">
            <Button variant="primary">Sign in</Button>
          </SignInButton>
        </Show>
        <Show when="signed-in">
          <UserButton />
        </Show>
      </div>
    </header>
  );
}
