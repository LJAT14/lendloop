# LendLoop

Neighbours lend each other tools. List what you own, ask to borrow for a date range, approve or decline requests on your tools, and mark loans returned. n8n sends the emails: a notice whenever a request changes, and a daily reminder for overdue loans.

**Stack:** Next.js 16 (App Router, TypeScript) · Clerk v7 · Convex · Tailwind v4 · n8n (self-hosted, Docker)

- [Architecture](#architecture)
- [Setup](#setup)
- [Environment variables](#environment-variables)
- [Security choices](#security-choices)
- [Data minimisation](#data-minimisation)
- [Reliability and error handling](#reliability-and-error-handling)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Running in production](PRODUCTION.md)

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js app<br/>Clerk sign-in]
  end
  subgraph Convex
    F[Queries and mutations<br/>access checks in lib/auth.ts]
    DB[(tables: users, tools, requests,<br/>outboundEvents, automationActivity)]
    D[events.deliver<br/>internal action, retries]
    H[HTTP actions<br/>/n8n/overdue-loans<br/>/n8n/activity<br/>/health]
  end
  subgraph n8n
    W1[Request notifications]
    W2[Daily overdue reminders]
    W3[Error alerts]
  end
  SMTP[(SMTP)]

  UI -- Clerk JWT --> F
  F --> DB
  F -- same transaction:<br/>outbox row + schedule --> D
  D -- signed POST<br/>OUTBOUND secret --> W1
  W1 -- email --> SMTP
  W1 -- signed write-back<br/>INBOUND secret --> H
  W2 -- signed POST<br/>INBOUND secret --> H
  H -- signed response<br/>OUTBOUND secret --> W2
  W2 -- email --> SMTP
  W2 -- signed write-back --> H
  W1 -. on failure .-> W3
  W2 -. on failure .-> W3
  W3 -- alert --> SMTP
  H --> DB
```

**Request notification (Convex → n8n).** Every status change (created, approved, declined, cancelled, returned) writes an `outboundEvents` row in the same mutation as the change: a transactional outbox. If the mutation rolls back, nothing is sent; if it commits, delivery is guaranteed to be attempted. `events.deliver` signs the stored payload and POSTs it to the n8n webhook. n8n verifies the signature, answers `202`, drops duplicate `eventId`s, emails the person who did not act, and writes the result back to `/n8n/activity`.

**Daily overdue reminder (n8n → Convex).** At 09:00 UTC n8n calls `POST /n8n/overdue-loans` with a signed request. Convex returns approved loans past their due date that have not had a reminder today, each with a `reminderKey` of `overdue:<requestId>:<YYYY-MM-DD>`, and signs its response. n8n verifies the response, emails each borrower, and writes back with the `reminderKey` as the idempotency key. Once written back, that loan leaves today's list, so a re-run cannot email anyone twice in a day.

**Activity on each loan (bonus).** Each loan card has an "Automation activity" timeline that merges outbox delivery state (queued, retrying, handed to n8n, failed) with n8n's write-backs (email sent, email failed, reminder sent).

### Who can do what

All rules are enforced inside the Convex functions (`requireUser` / `requireAdmin` in `convex/lib/auth.ts`). The UI hides buttons for convenience only.

| Action | Who | Where enforced |
|---|---|---|
| See tool names and categories | Anyone, signed out | `tools.listPublic` returns only `name` and `category` |
| Browse with details, list a tool | Signed-in users | `tools.list`, `tools.create` |
| Remove a listing | Its owner (not while on loan), or an admin | `tools.remove` |
| Ask to borrow | Signed-in users, not for their own tool | `requests.create` |
| Approve or decline | The lender of that tool only | `requests.approve`, `requests.decline` |
| Cancel | The borrower, before the loan starts | `requests.cancel` |
| Mark returned | The lender, or an admin | `requests.markReturned` |
| See all loans and users, Trusted Lender flag, retry failed deliveries | Admins | `admin.*` |
| Make someone an admin | Only from the CLI or dashboard | `users.setRole` is an `internalMutation` |

Request rules in `requests.create`: valid ISO dates, start not in the past, end on or after start, at most 30 days long and 180 days ahead, no overlap with an approved loan (an overdue loan blocks up to today), no second pending request for the same tool, at most 20 pending requests per person. Approving a request declines any other pending request that overlaps it, and notifies those borrowers.

## Setup

Prerequisites: Node 22 or newer, Docker, a [Clerk](https://clerk.com) account and a [Convex](https://convex.dev) account (or self-hosted Convex, below).

### 1. App and Convex

```bash
npm install
npx convex dev          # logs in, creates the project, writes .env.local; keep it running
```

**Without a Convex account (self-hosted Convex in Docker).** Convex's backend is open source and is included in `docker-compose.yml` behind a profile:

```bash
npm run convex:up               # backend on :3210/:3211, dashboard on :6791
npm run convex:admin-key        # prints an admin key
```

Put these two lines in `.env.local` (and no `CONVEX_DEPLOYMENT` line), then run `npx convex dev` as usual; it pushes to the local backend with no login:

```
CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210
CONVEX_SELF_HOSTED_ADMIN_KEY=<the key>
NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210
```

Because Convex and n8n then share a Docker network, step 6 needs no tunnel: use `CONVEX_SITE_URL=http://convex-backend:3211` in `n8n/.env` and `npx convex env set N8N_REQUEST_WEBHOOK_URL http://n8n:5678/webhook/lendloop-request`.

### 2. Clerk

1. Create a Clerk application. Copy the publishable and secret keys into `.env.local` (see `.env.example`).
2. In Clerk, add the **Convex** JWT template (Dashboard → Integrations → Convex, or JWT templates → New → Convex). Keep its name `convex` and make sure it includes the `name` and `email` claims.
3. Copy the template's issuer (your Frontend API URL) and give it to Convex:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
```

### 3. Secrets shared with n8n

Generate two different secrets and set them on Convex. Put the same two values in `n8n/.env` later.

```bash
npm run gen:secret      # run twice
npx convex env set LENDLOOP_OUTBOUND_SECRET <first>
npx convex env set LENDLOOP_INBOUND_SECRET  <second>
```

### 4. Run the app

```bash
npm run dev             # http://localhost:3000
```

Sign in once, then make yourself an admin from the CLI (there is deliberately no way to do this from the browser):

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### 5. n8n

```bash
cp n8n/.env.example n8n/.env      # fill in: encryption key, both secrets, CONVEX_SITE_URL, emails
docker compose up -d              # n8n on :5678, Mailpit (test inbox) on :8025
```

1. Open http://localhost:5678 and create the n8n owner account.
2. Import the dev SMTP credential (points at Mailpit, no password) and the workflows:
   ```bash
   npm run n8n:import-dev-smtp
   npm run n8n:import
   ```
   Importing from the UI also works (Workflows → Import from file). Then pick the **LendLoop SMTP** credential on each email node, and check that both main workflows have **LendLoop: error alerts** as their error workflow (Workflow settings).
3. Activate all three: **LendLoop: request notifications**, **LendLoop: daily overdue reminders** and **LendLoop: error alerts** (n8n 3.x only runs an error workflow that is active). From the CLI:
   ```bash
   for id in LLrequestNotify1 LLoverdueRemind1 LLerrorAlert0001; do docker compose exec n8n n8n update:workflow --id=$id --active=true; done
   ```

### 6. Connect Convex to n8n

(Self-hosted Convex: skip this step and use the Docker-network URLs from step 1.)

Convex cloud needs a public HTTPS URL for the n8n webhook. For local testing, a tunnel works:

```bash
cloudflared tunnel --url http://localhost:5678       # or: ngrok http 5678
npx convex env set N8N_REQUEST_WEBHOOK_URL https://<tunnel-host>/webhook/lendloop-request
```

Set `N8N_PUBLIC_URL=https://<tunnel-host>/` in your shell or a root `.env` before `docker compose up` so n8n shows the right webhook URLs.

### 7. Try it

- With two accounts, list a tool with one and request it with the other. The lender's email appears in Mailpit (http://localhost:8025) and the loan card shows "New request notice handed to n8n" then "Email sent".
- Approve, decline, cancel or mark returned: each sends the matching email.
- Overdue reminders: approve a loan, backdate it so its end date has passed, then run the overdue workflow by hand (its **Run now (testing)** trigger, from the editor or the CLI):
  ```bash
  npx convex run devtools:backdateLoan '{"requestId":"<id>","days":8}'
  docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=LLoverdueRemind1
  ```
  (The extra port avoids a clash with the running n8n's task broker.) Running it a second time the same day sends nothing new.
- Failure handling: stop n8n (`docker compose stop n8n`) and make a request. The card shows "retrying", and after 6 attempts the delivery appears under Admin → Notification deliveries needing attention, with a Retry button.

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `CONVEX_DEPLOYMENT` | `.env.local` | Written by `npx convex dev` |
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Convex client URL (`.convex.cloud`) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk server key (used by `proxy.ts`) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Issuer of the `convex` JWT template |
| `LENDLOOP_OUTBOUND_SECRET` | Convex env **and** `n8n/.env` | Convex signs webhooks and responses; n8n verifies |
| `LENDLOOP_INBOUND_SECRET` | Convex env **and** `n8n/.env` | n8n signs its calls; Convex verifies |
| `N8N_REQUEST_WEBHOOK_URL` | Convex env | Public URL of the n8n webhook (`/webhook/lendloop-request`) |
| `N8N_ENCRYPTION_KEY` | `n8n/.env` | Encrypts credentials stored in n8n |
| `CONVEX_SITE_URL` | `n8n/.env` | Convex HTTP actions base URL (`.convex.site`) |
| `LENDLOOP_APP_URL` | `n8n/.env` | Link included in emails |
| `LENDLOOP_FROM_EMAIL` | `n8n/.env` | Sender address |
| `LENDLOOP_ADMIN_EMAIL` | `n8n/.env` | Where error alerts go |
| `N8N_PUBLIC_URL` | shell or root `.env` (optional) | Public base URL n8n uses for webhooks |

`.env`, `.env.local` and `n8n/.env` are git-ignored.

## Security choices

**Authorisation lives in the backend.** Every public Convex function starts with `requireUser` or `requireAdmin` and checks ownership against the database row, never against anything the client sends. The role is read from the `users` table, and it can only change through an internal mutation run from the CLI. The browser cannot call internal functions at all.

**Signed in both directions, with separate secrets.** Convex → n8n uses `LENDLOOP_OUTBOUND_SECRET`; n8n → Convex uses `LENDLOOP_INBOUND_SECRET`. A leak of one does not let an attacker forge the other direction. The scheme (`convex/lib/hmac.ts`, mirrored in the n8n Code nodes):

- `X-LendLoop-Signature: sha256=hex(HMAC_SHA256(secret, "<timestamp>.<raw body>"))` plus `X-LendLoop-Timestamp: <unix seconds>`.
- The timestamp is inside the signed message, and requests more than 5 minutes old or ahead are rejected, which limits replay.
- Comparison is constant-time (`timingSafeEqual` in n8n, a XOR loop in Convex).
- The receiver verifies the **raw** bytes. n8n's webhook keeps the raw body, so re-serialisation cannot break or bypass the check.
- Convex also signs its `/n8n/overdue-loans` **response**, and n8n refuses to email anyone if that signature fails. Otherwise a spoofed response could send emails to arbitrary addresses.

Within the 5-minute window a captured request could be replayed. That is harmless here: `/n8n/activity` is idempotent and `/n8n/overdue-loans` only reads.

**Strict HTTP endpoints.** Bodies over 10 KB get `413`, checked against `Content-Length` and again after reading. A bad signature gets a bare `401` and the reason goes only to the Convex log. A missing secret gets `503`, so a misconfiguration fails closed and visibly. Write-backs are validated field by field: `kind` from an allowlist, `status` from an allowlist, the idempotency key against `^[A-Za-z0-9:._-]{1,200}$`, the request id through `normalizeId`, and `detail` capped at 200 characters.

**No secrets in code or exports.** The workflow JSON reads secrets with `$env.…` and refers to the SMTP credential by name. n8n encrypts stored credentials with `N8N_ENCRYPTION_KEY`. A test checks the JSON for anything that looks like a secret.

**Input limits.** Tool names are 2–80 characters, descriptions up to 1,000, categories and conditions come from fixed lists, and dates are strictly validated (`2026-02-30` is rejected).

**Web headers.** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a restrictive permissions policy (`next.config.ts`). n8n and Mailpit bind to `127.0.0.1` only.

## Data minimisation

- **User mirror:** Convex stores only what the app needs from Clerk: display name, email (for notifications), role and the Trusted Lender flag.
- **Public page:** tool name and category only. No owner, description, condition or availability details.
- **Other users' emails never reach the browser.** Everyone else is shown by display name and badge (`userSummary`). The admin user list shows masked emails (`j•••@example.com`).
- **Webhook payload** (`lib/outbox.ts`): event type and id, request id, status and dates, tool name, the recipient's first name and email, and the other person's first name. No descriptions, no internal user ids, no second email address.
- **The payload is cleared once delivered.** Only failed events keep it, so an admin can retry.
- **Overdue list:** the borrower's first name and email, the tool name, the due date and the lender's first name.
- **Write-backs carry no personal data:** request id, idempotency key, kind, status and a short note. SMTP error text is not stored, because it can contain the recipient's address.
- **n8n keeps less:** successful executions are not saved (they contain emails), failed ones are kept for debugging and pruned after 14 days, and error alerts contain only workflow and execution metadata.

## Reliability and error handling

| Failure | What happens |
|---|---|
| n8n down, slow (>10 s) or returning 5xx/429/408 | Retried with exponential backoff and jitter: 30 s, 1, 2, 4, 8 min (6 attempts). Each attempt is signed with a fresh timestamp. |
| n8n returns another 4xx (e.g. bad signature) | Marked failed straight away, since retrying would repeat the error |
| Retries exhausted | Event marked `failed`, logged, shown under Admin with a Retry button and on the loan card |
| Duplicate delivery (retry after a lost response, admin retry) | n8n's Remove Duplicates node drops a repeated `eventId` |
| SMTP fails | Email nodes retry 3 times. Then the error branch writes `notification_failed` / `overdue_reminder_failed` to the loan |
| Write-back to Convex fails | HTTP node retries 3 times, then the run fails and the error workflow emails the admin |
| Repeated write-back | Stored once per `idempotencyKey`. Convex mutations are serializable, so two concurrent identical calls cannot both insert |
| Overdue workflow re-run on the same day | Loans already reminded today are excluded server-side. Failed reminders use a different key, so a re-run retries only those |
| Any unexpected workflow error | The error workflow emails `LENDLOOP_ADMIN_EMAIL` with the workflow, node, message and execution link |

n8n answers `202` as soon as the signature checks out, before de-duplication and email. Convex therefore records "handed to n8n", and failures after that point are n8n's job (retries, failure write-back, admin alert). This order means de-duplication can never swallow a legitimate Convex retry. The trade-off is that if n8n crashes between acknowledging and sending, that email is lost and the admin is alerted rather than the email being retried automatically. For notifications, I preferred that over the risk of duplicate emails.

## Tests

```bash
npm test          # node:test, no extra dependencies
```

- `tests/hmac.test.ts`: signing format, agreement with Node's `crypto` (what n8n uses), tampered body, wrong secret, changed timestamp, replay window edges, missing or malformed headers, missing secret.
- `tests/dates.test.ts`: strict ISO validation (leap years, impossible dates), UTC "today", inclusive overlap edges, month and year boundaries.
- `tests/retry.test.ts`: backoff schedule, jitter bound, total retry time, which HTTP statuses are retried.
- `tests/n8n-workflows.test.ts`: runs the JavaScript from the exported n8n Code nodes against signatures made by `convex/lib/hmac.ts`, in both directions. n8n accepts Convex's webhook and rejects tampered, stale and unsigned ones. Convex accepts n8n's write-backs and overdue request. n8n refuses a tampered overdue list. Also checks the email text, the idempotency keys, the workflow wiring, that every HTTP and email node retries, that both main workflows use the error workflow, and that no secrets are in the JSON.

`npm run typecheck` and `npm run build` run TypeScript over the app and the Convex functions.

## Project layout

```
app/                 layout (Clerk + Convex providers), page, Tailwind styles
components/          Header, PublicHome, SignedInApp (tabs), Browse, MyListings,
                     LoansTabs (My requests, Incoming), Admin, LoanCard, ui
convex/
  schema.ts          tables and indexes
  lib/auth.ts        requireUser / requireAdmin
  lib/hmac.ts        sign / verify
  lib/outbox.ts      enqueueRequestEvent (transactional outbox)
  lib/views.ts       loanView (with activity), userSummary, isOnLoan
  lib/dates.ts       date validation and arithmetic (UTC)
  lib/retry.ts       backoff policy
  tools.ts           listings
  requests.ts        borrow requests and loans
  events.ts          outbox delivery with retries
  admin.ts           admin queries and actions
  automation.ts      overdue list and idempotent write-back
  http.ts            /n8n/overdue-loans, /n8n/activity, /health
  users.ts           user sync, setRole (internal)
  devtools.ts        backdateLoan (internal, for testing reminders)
n8n/workflows/       importable workflow JSON (3 workflows)
n8n/dev-credentials/ Mailpit SMTP credential for local testing (no secret)
proxy.ts             Clerk middleware (Next 16 name for middleware.ts)
docker-compose.yml   n8n + Mailpit
tests/               unit tests
```
