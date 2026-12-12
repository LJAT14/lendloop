// Next.js 16 renamed middleware.ts to proxy.ts.
// Clerk's middleware keeps the session cookie fresh. It does not guard data:
// every Convex function checks the caller itself (convex/lib/auth.ts).
import { clerkMiddleware } from "@clerk/nextjs/server";

export default clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
